package dev.mars.jtable.pipeline.execution;

import dev.mars.jtable.core.schema.*;
import dev.mars.jtable.io.common.engine.*;
import dev.mars.jtable.io.common.stream.*;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import dev.mars.jtable.sql.PortableSql;
import java.util.regex.Pattern;

/** Both modes share compilation, loading, typed stages and serialization. Only execution opens a file sink. */
public final class CsvPipeline {
    public static final int PREVIEW_ROWS = 5;
    public static final int SAMPLE_BYTES = 256 * 1024;
    public static final int MAX_ROWS = 250_000;
    private static final Pattern LOCATION = Pattern.compile("^Line ([0-9]{1,9}):");

    public interface Ports {
        ExecutionEngine sqlite() throws IOException;
        ExecutionEngine duckdb() throws IOException;
        RecordSource sample(String csv, Recipe.Binding binding) throws IOException;
        RecordSource input(UUID org, UUID ns, Recipe.Binding binding, boolean primary) throws IOException;
        RecordSink render(StringWriter csv, TableSchema schema, Connector settings) throws IOException;
        RecordSink stage(UUID org, UUID ns, UUID run, TableSchema schema, Connector settings) throws IOException;
        String test(UUID org, UUID ns, UUID provider, String format, boolean get) throws IOException;
    }

    public interface Control {
        void progress(int read, int written);
        default void progress(String phase, int read, int written) { progress(read, written); }
        void beforePublication(int read, int written);
    }

    public static final class Cancelled extends RuntimeException {}
    public record Sample(List<String> columns, List<List<String>> rows, int limit, boolean limitReached,
                         String csv, String engineVersion, String engine, List<RecipePlan.Column> lineage,
                         Map<String, Long> stageRows, String format, String prepared, int skipped) {}
    public record Outcome(String status, String destination, int read, int written, int rejected,
                          String engineVersion, String issue, Sample preview, int skipped) {}

    public String test(UUID org, UUID ns, UUID provider, String format, boolean get) throws IOException {
        return ports.test(org, ns, provider, format, get);
    }

    private final Ports ports;
    public CsvPipeline(Ports ports) { this.ports = Objects.requireNonNull(ports); }

    public Outcome preview(String sample) { return preview(sample, null); }

    public Outcome preview(String sample, Recipe recipe) {
        return preview(sample, recipe, null);
    }

    public Outcome preview(String sample, Recipe recipe, Progress progress) {
        return preview(sample, recipe, progress, null);
    }

    public Outcome preview(String sample, Recipe recipe, Progress progress, String target) {
        if (sample == null || sample.isBlank() || sample.getBytes(StandardCharsets.UTF_8).length > SAMPLE_BYTES) {
            return new Outcome("FAILED", "NOT_STARTED", 0, 0, 0, null, "sample-required-or-too-large", null, 0);
        }
        return new Transfer(null, recipe, progress, target, PREVIEW_ROWS).process(null, null, null, sample);
    }

    public Outcome execute(UUID org, UUID ns, UUID run, Control control) {
        return execute(org, ns, run, control, null);
    }

    public Outcome execute(UUID org, UUID ns, UUID run, Control control, Recipe recipe) {
        return execute(org, ns, run, control, recipe, null);
    }

    public Outcome execute(UUID org, UUID ns, UUID run, Control control, Recipe recipe, Progress progress) {
        return new Transfer(Objects.requireNonNull(control), recipe, progress, null, PREVIEW_ROWS).process(org, ns, run, null);
    }


    /** The lesson accepts a fixed fixture and never opens a deployment source or destination. */
    public Outcome holdingsLesson(String csv) {
        if (!LESSON.equals(csv)) throw new IllegalArgumentException("Use the lesson file");
        var input = new Recipe.Binding("Holdings",UUID.fromString("9dfbad92-8f59-4ce3-a1c0-f8f2bc34e7ca"),1,List.of(
                new Recipe.Field("account",LogicalType.STRING,false),
                new Recipe.Field("units",LogicalType.INT32,false),
                new Recipe.Field("price",LogicalType.DOUBLE,false),
                new Recipe.Field("rate",LogicalType.DOUBLE,false)));
        var recipe = new Recipe("sqlite", List.of(input), List.of(
                new Recipe.Stage(Recipe.StageKind.TRANSFORMATION,"Amounts",List.of("Holdings"),
                        "select account,units*price as amount,rate from Holdings",false,null,null),
                new Recipe.Stage(Recipe.StageKind.OUTPUT,"Converted",List.of("Amounts"),
                        "select account,amount*rate as usd from Amounts order by account",false,null,null)),
                Connector.of("JSON"));
        return new Transfer(null,recipe,null,null,13).process(null,null,null,csv);
    }

    public static final String LESSON = """
            account,units,price,rate
            "A, Fund",2,10,1
            B,3,5,1.2
            C,5,2,1.5
            D,4,4,0.75
            E,1,7,1.25
            F,6,3,0.01
            G,2,5,1.2
            H,8,1,1
            J,1,100,0.01
            K,2,9,0.75
            L,5,10,1
            M,2,5,1.2
            """;

    private final class Transfer {
        private final Control control;
        private final Progress progress;
        private final boolean preview;
        private final long started = System.nanoTime();
        private int read, written, rejected, skipped;
        private final Map<String, RecordSource> staged = new LinkedHashMap<>();
        private final Recipe recipe;
        private RecipePlan plan;
        private final Map<String, Long> counts = new LinkedHashMap<>();
        private boolean capped;
        private String version;
        private String phase = "engine";
        private boolean publishing, committed;

        private final int previewLimit;
        private final String target;
        private final Set<String> required = new HashSet<>();
        private List<RecipePlan.Column> columns = List.of();

        Transfer(Control control, Recipe recipe, Progress progress, String target, int previewLimit) {
            this.previewLimit = previewLimit;
            this.target = target;
            this.progress = progress;
            this.recipe = recipe;
            this.control = control;
            preview = control == null;
        }

        void checkpoint() throws IOException {
            if (Thread.currentThread().isInterrupted()) throw new Cancelled();
            if (System.nanoTime() - started > TimeUnit.SECONDS.toNanos(preview ? 10 : 120)) {
                phase = "deadline";
                throw new IOException();
            }
            if (progress != null) progress.report(new Progress.Snapshot(phase, read, written, skipped, rejected));
            if (!preview) control.progress(phase, read, written);
        }

        private ExecutionEngine open(UUID org, UUID ns) throws IOException {
            checkpoint();
            if (recipe == null) return ports.sqlite();
            phase = "compile";
            plan = RecipePlan.compile(recipe);
            columns = plan.output();
            if (target != null) {
                required.add(target);
                for (var step : plan.steps().reversed()) {
                    if (required.contains(step.stage().name())) required.addAll(step.stage().inputs());
                    if (target.equals(step.stage().name())) columns = step.columns();
                }
                for (var b : recipe.bindings()) if (b.alias().equals(target)) {
                    columns = b.fields().stream().map(f -> new RecipePlan.Column(f.name(),f.type(),f.nullable(),
                            List.of(new RecipePlan.Origin(b.alias(),b.providerId(),b.version(),f.name())))).toList();
                }
            }
            if (!preview) {
                phase = "http";
                for (var binding : recipe.bindings()) if (binding.connector().format().equals("HTTP_JSON")) {
                    checkpoint();
                    staged.put(binding.alias(), ports.input(org, ns, binding, false));
                }
            }
            phase = "engine";
            return recipe.engine().equals("duckdb") ? ports.duckdb() : ports.sqlite();
        }

        private DatasetHandle prepare(ExecutionEngine engine, UUID org, UUID ns, String sample) throws IOException {
            phase = "input";
            if (recipe == null) {
                try (var source = preview ? ports.sample(sample, null) : ports.input(org, ns, null, true)) {
                    var result = engine.load("source", limited(source, source.schema()));
                    skipped += source.skipped();
                    return result;
                }
            }
            var samples = preview ? recipe.samples(sample) : Map.<String,String>of();
            var tables = new LinkedHashMap<String,DatasetHandle>();
            for (var binding : recipe.bindings()) {
                if (target != null && !required.contains(binding.alias())) continue;
                checkpoint();
                try (var source = preview ? ports.sample(samples.get(binding.alias()), binding)
                        : staged.containsKey(binding.alias()) ? staged.remove(binding.alias())
                        : ports.input(org, ns, binding, tables.isEmpty())) {
                    var schema = binding.schema();
                    if (schema.size() != source.schema().size()) throw new IOException("Schema changed");
                    for (int i = 0; i < schema.size(); i++)
                        if (!schema.column(i).name().equals(source.schema().column(i).name())) throw new IOException("Header changed");
                    var loaded = engine.load(binding.alias(), limited(source, schema));
                    skipped += source.skipped();
                    tables.put(binding.alias(), loaded);
                    counts.put(binding.alias(), loaded.rowCount());
                }
            }
            long remaining = preview ? 10000 : 1_000_000;
            var joins = new PortableSql.JoinBudget(remaining);
            DatasetHandle result = null;
            for (var step : plan.steps()) {
                var stage = step.stage();
                if (target != null && !required.contains(stage.name())) continue;
                phase = "stage-" + stage.name();
                checkpoint();
                result = materialize(step, engine, tables, Math.min(MAX_ROWS, remaining), joins);
                remaining -= result.rowCount();
                if (stage.kind() == Recipe.StageKind.VALIDATION) {
                    int invalid = Math.toIntExact(tables.get(stage.inputs().getFirst()).rowCount() - result.rowCount());
                    rejected += invalid;
                    if (invalid > 0 && !stage.rejectInvalid()) throw new IOException("Validation failed");
                }
                tables.put(stage.name(), result);
                counts.put(stage.name(), result.rowCount());
            }
            if (target != null) {
                if (!tables.containsKey(target)) throw new IOException("Unknown result");
                return tables.get(target);
            }
            return result;
        }

        // A native operation can outlast a worker lease. Only the monitor checks the
        // lease while JDBC is blocked. It must finish before the next checkpoint.
        private DatasetHandle materialize(RecipePlan.Step step, ExecutionEngine engine,
                                          Map<String, DatasetHandle> tables, long limit,
                                          PortableSql.JoinBudget joins) throws IOException {
            var done = new CountDownLatch(1);
            var failure = new Exception[1];
            var watcher = Thread.startVirtualThread(() -> {
                try {
                    while (!done.await(250, TimeUnit.MILLISECONDS)) {
                        try { checkpoint(); }
                        catch (IOException | RuntimeException problem) {
                            failure[0] = problem;
                            do {
                                try { engine.cancelStatement(); }
                                catch (IOException ignored) { /* A completed statement may already be closed. */ }
                            } while (!done.await(250, TimeUnit.MILLISECONDS));
                            break;
                        }
                    }
                } catch (InterruptedException interrupted) { Thread.currentThread().interrupt(); }
            });
            try {
                return step.plan().execute(engine, step.stage().name(), tables, List.of(), limit, joins);
            } finally {
                done.countDown();
                boolean interrupted = false;
                while (watcher.isAlive()) {
                    try { watcher.join(); }
                    catch (InterruptedException e) { interrupted = true; }
                }
                if (interrupted) {
                    Thread.currentThread().interrupt();
                    throw new Cancelled();
                }
                if (failure[0] instanceof IOException io) throw io;
                if (failure[0] instanceof RuntimeException runtime) throw runtime;
            }
        }

        Outcome process(UUID org, UUID ns, UUID run, String sample) {
            var buffer = new StringWriter();
            List<List<String>> rows = new ArrayList<>();
            Connector output = recipe == null || target != null && !target.equals(recipe.stages().getLast().name())
                    ? Connector.CSV : recipe.destination();
            try (var engine = open(org, ns)) {
                version = engine.version();
                checkpoint();
                var dataset = prepare(engine, org, ns, sample);
                phase = "output";
                checkpoint();
                var schema = dataset.schema();
                int previewChars = 0;
                try (var scan = engine.scan(dataset, preview ? 1 : 128);
                     var sink = preview ? ports.render(buffer, schema, output) : ports.stage(org, ns, run, schema, output)) {
                    RecordBatch batch;
                    while ((batch = scan.nextBatch()) != null) {
                        checkpoint();
                        if (preview && written == previewLimit) { capped = true; break; }
                        if (preview) {
                            for (var cell : batch.row(0)) {
                                if (cell instanceof String text) previewChars += text.length();
                            }
                            if (previewChars > SAMPLE_BYTES * 2) {
                                phase = "preview-size";
                                throw new IOException("Prepared sample exceeds the output budget");
                            }
                        }
                        sink.write(batch);
                        written += batch.rowCount();
                        if (preview) {
                            for (int i = 0; i < batch.rowCount(); i++) {
                                List<String> row = new ArrayList<>();
                                for (Object cell : batch.row(i)) row.add(cell == null ? null : ValueNormalizer.toText(cell));
                                rows.add(Collections.unmodifiableList(row));
                            }
                        }
                    }
                    if (!preview && written != dataset.rowCount()) throw new IOException();
                    checkpoint();
                    if (!preview) {
                        control.beforePublication(read, written);
                        publishing = true;
                    }
                    sink.complete();
                    committed = !preview;
                }
                var result = preview ? new Sample(schema.columns().stream().map(ColumnDefinition::name).toList(),
                        List.copyOf(rows), previewLimit, capped, output.format().equals("CSV") ? buffer.toString() : null, version, engine.name(),
                        columns, Map.copyOf(counts), output.format(),
                        output.database() ? null : buffer.toString(), skipped) : null;
                return new Outcome("COMPLETED", committed ? "COMMITTED" : "NOT_STARTED", read, written,
                        rejected, version, null, result, skipped);
            } catch (Cancelled e) {
                return new Outcome("CANCELLED", uncertain(e) ? "UNKNOWN" : "NOT_STARTED", read, written,
                        rejected, version, null, null, skipped);
            } catch (IOException | RuntimeException e) {
                var line = LOCATION.matcher(Objects.toString(e.getMessage(), ""));
                boolean malformed = phase.equals("input") && line.find();
                boolean located = phase.equals("input") && Objects.toString(e.getMessage(), "").matches("Record [0-9]+: invalid input");
                String issue = located ? e.getMessage().split(":")[0].replace(" ", "-") : malformed ? "csv-line-" + line.group(1) : phase + "-failed";
                if (committed) return new Outcome("COMPLETED", "COMMITTED", read, written, rejected, version, "cleanup-failed", null, skipped);
                String destination = publishing || uncertain(e) ? "UNKNOWN" : "NOT_STARTED";
                return new Outcome("FAILED", destination, read, written, malformed || located ? 1 : rejected, version, issue, null, skipped);
            } finally {
                for (var source : staged.values()) try { source.close(); } catch (IOException ignored) {}
            }
        }

        private boolean uncertain(Throwable failure) {
            return failure instanceof RecordSink.UncertainRollback ||
                    Arrays.stream(failure.getSuppressed()).anyMatch(this::uncertain);
        }

        private RecordSource limited(RecordSource source, TableSchema schema) {
            return new RecordSource() {
                private int seen;
                @Override public TableSchema schema() { return schema; }
                @Override public void close() { /* process owns the underlying source */ }
                @Override public RecordBatch nextBatch() throws IOException {
                    checkpoint();
                    if (preview && seen == previewLimit) { capped = true; return null; }
                    var batch = source.nextBatch();
                    if (batch == null) return null;
                    if (preview && batch.rowCount() > previewLimit - seen) {
                        var slice = RecordBatch.builder(source.schema(), previewLimit - seen);
                        for (int i = 0; i < previewLimit - seen; i++) slice.add(batch.row(i));
                        batch = slice.build();
                    }
                    if (batch.rowCount() > MAX_ROWS - read) {
                        phase = "row-limit";
                        throw new IOException();
                    }
                    read += batch.rowCount();
                    seen += batch.rowCount();
                    if (recipe == null) return batch;
                    var typed = RecordBatch.builder(schema, batch.rowCount());
                    for (int i = 0; i < batch.rowCount(); i++) {
                        var row = new Object[schema.size()];
                        for (int j = 0; j < row.length; j++) {
                            String text = (String) batch.value(i, j);
                            var field = schema.column(j);
                            row[j] = text == null ? ValueNormalizer.checkTyped(null, field) : ValueNormalizer.fromText(text, field);
                        }
                        typed.add(row);
                    }
                    return typed.build();
                }
            };
        }
    }
}
