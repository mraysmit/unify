package dev.mars.jtable.pipeline.execution;

import dev.mars.jtable.core.schema.*;
import dev.mars.jtable.io.common.engine.*;
import dev.mars.jtable.io.common.stream.*;
import dev.mars.jtable.pipeline.execution.Diagnostics.*;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import dev.mars.jtable.sql.PortableSql;
import java.util.regex.Pattern;

/** Both modes share compilation, loading, typed stages and serialization. Only execution opens a file sink. */
public final class CsvPipeline {
    public static final int PREVIEW_ROWS = 100;
    public static final int MAX_PREVIEW_ROWS = 1000;
    public static final int SAMPLE_BYTES = 256 * 1024;
    public static final int MAX_ROWS = 250_000;
    private static final Pattern LOCATION = Pattern.compile("^Line ([0-9]{1,9}):");

    public interface Ports {
        ExecutionEngine sqlite() throws IOException;
        ExecutionEngine duckdb() throws IOException;
        RecordSource sample(String csv, Recipe.Binding binding) throws IOException;
        /** A null endpoint selects the settings that the deployment provides for the reader. */
        RecordSource input(UUID org, UUID ns, Recipe.Binding binding, boolean primary, Endpoint endpoint, Wait wait)
                throws IOException;
        RecordSink render(StringWriter csv, TableSchema schema, Connector settings) throws IOException;
        RecordSink stage(UUID org, UUID ns, UUID run, TableSchema schema, Connector settings, Endpoint endpoint, String resource)
                throws IOException;
        String test(UUID org, UUID ns, UUID provider, String format, boolean get) throws IOException;
        String probe(UUID org, UUID ns, Endpoint endpoint, boolean get) throws IOException;
    }

    /** Called while a source is slow to answer, so that the run keeps its lease and can still be cancelled. */
    public interface Wait { void check() throws IOException; }

    public enum Reach { REACHABLE, AUTHENTICATION_FAILED, UNREACHABLE, TIMED_OUT, REJECTED, NOT_PERMITTED }

    /** Why an endpoint could not be used. The message is safe to show and holds no address, path or secret. */
    public static final class Refused extends IOException {
        private final Reach outcome;
        public Refused(Reach outcome, String message) { super(message); this.outcome = outcome; }
        public Reach outcome() { return outcome; }
    }

    public interface Control {
        void progress(int read, int written);
        default void progress(String phase, int read, int written) { progress(read, written); }
        void beforePublication(int read, int written);
    }

    public static final class Cancelled extends RuntimeException {}
    public record Sample(List<String> columns, List<List<String>> rows, int limit, boolean limitReached,
                         String csv, String preparedBase64, String engineVersion, String engine, List<RecipePlan.Column> lineage,
                         Map<String, Long> stageRows, String format, String prepared, int skipped,
                         List<SourceSample> sources, List<RowOrigin> origins, List<PreviewIssue> issues, List<JoinCounts> joins) {}
    /** {@code issue} is the code that a run keeps. {@code problem} explains the same failure to the author. */
    public record Outcome(String status, String destination, int read, int written, int rejected,
                          String engineVersion, String issue, Sample preview, int skipped, PreviewIssue problem,
                          Map<String,Long> stageRows, List<JoinCounts> joins) {
        public Outcome {
            stageRows = Map.copyOf(stageRows);
            joins = List.copyOf(joins);
        }
    }

    public String test(UUID org, UUID ns, UUID provider, String format, boolean get) throws IOException {
        return ports.test(org, ns, provider, format, get);
    }

    public String probe(UUID org, UUID ns, Endpoint endpoint, boolean get) throws IOException {
        return ports.probe(org, ns, endpoint, get);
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
        return preview(sample, recipe, progress, target, PREVIEW_ROWS);
    }

    public Outcome preview(String sample, Recipe recipe, Progress progress, String target, int limit) {
        return preview(sample, recipe, progress, target, limit, limit);
    }

    public Outcome preview(String sample, Recipe recipe, Progress progress, String target, int limit, int resultLimit) {
        if (limit < 1 || limit > MAX_PREVIEW_ROWS || resultLimit < 1 || resultLimit > MAX_PREVIEW_ROWS)
            throw new IllegalArgumentException("Invalid preview limit");
        if (sample == null || sample.isBlank() || sample.getBytes(StandardCharsets.UTF_8).length > SAMPLE_BYTES) {
            return new Outcome("FAILED", "NOT_STARTED", 0, 0, 0, null, "sample-required-or-too-large", null, 0,
                    new PreviewIssue(Severity.ERROR, null, "Add sample records first. A sample can hold up to 256 KiB.", List.of()), Map.of(), List.of());
        }
        return new Transfer(null, recipe, progress, target, limit, resultLimit, Map.of()).process(null, null, null, sample);
    }

    public Outcome execute(UUID org, UUID ns, UUID run, Control control) {
        return execute(org, ns, run, control, null);
    }

    public Outcome execute(UUID org, UUID ns, UUID run, Control control, Recipe recipe) {
        return execute(org, ns, run, control, recipe, null);
    }

    public Outcome execute(UUID org, UUID ns, UUID run, Control control, Recipe recipe, Progress progress) {
        return execute(org, ns, run, control, recipe, progress, Map.of());
    }

    /** Every saved connection in the recipe needs its resolved endpoint. */
    public Outcome execute(UUID org, UUID ns, UUID run, Control control, Recipe recipe, Progress progress,
                           Map<Recipe.ConnectionPin, Endpoint> endpoints) {
        return new Transfer(Objects.requireNonNull(control), recipe, progress, null, PREVIEW_ROWS, PREVIEW_ROWS, endpoints)
                .process(org, ns, run, null);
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
        return new Transfer(null,recipe,null,null,13,13,Map.of()).process(null,null,null,csv);
    }

    /** The five-column course has its own answer key. No connection or destination is accepted. */
    public static final String POSITIONS = """
            Account,ISIN,Quantity,Price,Currency
            " A, Fund ",US001,2,10.00,usd
            B,US002,3,5.00,EUR
            C,US003,5,2.00,GBP
            D,US004,4,4.00,CAD
            E,US005,1,7.00,CHF
            F,US006,6,3.00,JPY
            G,US007,2,5.00,EUR
            H,US008,8,1.00,USD
            J,US009,1,100.00,JPY
            K,US010,2,9.00,GBP
            L,US011,5,10.00,USD
            M,US012,2,5.00,EUR
            """;

    public Outcome positionsLesson(String csv) {
        if (!POSITIONS.equals(csv)) throw new IllegalArgumentException("Use the course file");
        var input = new Recipe.Binding("h",UUID.fromString("bc7d3f39-31b7-40e4-a7a1-125ffbc807dd"),1,List.of(
                new Recipe.Field("Account",LogicalType.STRING,false),
                new Recipe.Field("ISIN",LogicalType.STRING,false),
                new Recipe.Field("Quantity",LogicalType.INT32,false),
                new Recipe.Field("Price",LogicalType.DOUBLE,false),
                new Recipe.Field("Currency",LogicalType.STRING,false)));
        var output = new Recipe.Stage(Recipe.StageKind.OUTPUT,"Report",List.of("h"),
                "select Account as portfolio, ISIN as isin, Quantity as units, Price as price, Currency as currency from h",
                false,null,null);
        var recipe = new Recipe("sqlite",List.of(input),List.of(output),Connector.of("JSON"));
        return new Transfer(null,recipe,null,null,13,13,Map.of()).process(null,null,null,csv);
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

        private final int sourceLimit, resultLimit;
        private final String target;
        private final Set<String> required = new HashSet<>();
        private List<RecipePlan.Column> columns = List.of();
        private final Map<Recipe.ConnectionPin, Endpoint> endpoints;
        private final Map<String, DatasetHandle> tables = new LinkedHashMap<>();
        private final Map<String, SourceSample> sources = new LinkedHashMap<>();
        private final List<RecipePlan.Step> ran = new ArrayList<>();
        private String current;
        private int completed, total = 1;
        private PreviewIssue problem;

        Transfer(Control control, Recipe recipe, Progress progress, String target, int sourceLimit, int resultLimit,
                 Map<Recipe.ConnectionPin, Endpoint> endpoints) {
            this.endpoints = Map.copyOf(endpoints);
            this.sourceLimit = sourceLimit;
            this.resultLimit = resultLimit;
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
            if (progress != null) progress.report(new Progress.Snapshot(phase, current, completed, total, read, written, skipped, rejected));
            if (!preview) control.progress(phase, read, written);
        }

        private Endpoint endpoint(Recipe.ConnectionPin pin) { return pin == null ? null : endpoints.get(pin.saved()); }

        private ExecutionEngine open(UUID org, UUID ns) throws IOException {
            checkpoint();
            if (recipe == null) return ports.sqlite();
            phase = "compile";
            try { plan = RecipePlan.compile(recipe); }
            catch (PortableSql.QueryProblem invalid) {
                String text = invalid.getMessage();
                for (var stage : recipe.stages()) if (text.startsWith(stage.name() + ": ")) current = stage.name();
                throw stop("Invalid query", (current == null ? text : text.substring(current.length() + 2)) + ".", List.of());
            }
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
            total = (int) (recipe.bindings().stream().filter(b -> needed(b.alias())).count()
                    + recipe.stages().stream().filter(s -> needed(s.name())).count());
            if (!preview) {
                phase = "connection";
                if (!endpoints.keySet().containsAll(recipe.connections())) throw new IOException("Unresolved connection");
                phase = "http";
                for (var binding : recipe.bindings()) if (binding.connector().format().equals("HTTP_JSON")) {
                    checkpoint();
                    staged.put(binding.alias(), ports.input(org, ns, binding, false, endpoint(binding.connection()), this::checkpoint));
                }
            }
            phase = "engine";
            return recipe.engine().equals("duckdb") ? ports.duckdb() : ports.sqlite();
        }

        private boolean needed(String name) { return target == null || required.contains(name); }

        /** Records why the operation stops, for its author. The caller throws the result. */
        private IOException stop(String message, String explanation, List<SourceRecords> records) {
            problem = new PreviewIssue(Severity.ERROR, current, explanation, records);
            return new IOException(message);
        }

        private Map<String, String> samples(String sample) throws IOException {
            try { return recipe.samples(sample, this::needed); }
            catch (Recipe.MissingSample missing) {
                current = missing.alias;
                throw stop("Missing sample", "Add sample records for this source.", List.of());
            } catch (IOException invalid) {
                throw stop("Missing samples", "This pipeline has several sources. Supply a JSON object with one sample for each source alias.", List.of());
            }
        }

        private DatasetHandle prepare(ExecutionEngine engine, UUID org, UUID ns, String sample) throws IOException {
            phase = "input";
            if (recipe == null) {
                current = "Source";
                try (var source = preview ? ports.sample(sample, null) : ports.input(org, ns, null, true, null, this::checkpoint)) {
                    var taken = new Taken(current, source.schema());
                    var result = engine.load(current, limited(source, source.schema(), taken));
                    skipped += source.skipped();
                    tables.put(current, result);
                    counts.put(current, result.rowCount());
                    sources.put(current, taken.sample());
                    completed++;
                    return result;
                }
            }
            var samples = preview ? samples(sample) : Map.<String,String>of();
            for (var binding : recipe.bindings()) {
                if (!needed(binding.alias())) continue;
                current = binding.alias();
                checkpoint();
                try (var source = preview ? ports.sample(samples.get(binding.alias()), binding)
                        : staged.containsKey(binding.alias()) ? staged.remove(binding.alias())
                        : ports.input(org, ns, binding, tables.isEmpty(), endpoint(binding.connection()),
                                this::checkpoint)) {
                    var schema = binding.schema();
                    boolean same = schema.size() == source.schema().size();
                    for (int i = 0; same && i < schema.size(); i++) same = schema.column(i).name().equals(source.schema().column(i).name());
                    if (!same) throw stop("Header changed", "The records have different fields. This source declares "
                            + Diagnostics.fields(binding) + ".", List.of());
                    var taken = new Taken(binding.alias(), schema);
                    var loaded = engine.load(binding.alias(), limited(source, schema, taken));
                    skipped += source.skipped();
                    tables.put(binding.alias(), loaded);
                    sources.put(binding.alias(), taken.sample());
                    counts.put(binding.alias(), loaded.rowCount());
                    completed++;
                }
            }
            long remaining = preview ? 10000 : 1_000_000;
            var joins = new PortableSql.JoinBudget(remaining);
            DatasetHandle result = null;
            for (var step : plan.steps()) {
                var stage = step.stage();
                if (!needed(stage.name())) continue;
                phase = "relationship-" + stage.name();
                current = stage.name();
                for (var side : step.unique()) {
                    checkpoint();
                    String check = UUID.randomUUID().toString();
                    var found = guarded(engine, () -> side.repeated().execute(engine, check, tables, List.of(), 1, joins));
                    if (found.rowCount() > 0) throw stop("Repeated key", "A key repeats in " + side.input() + ", where " + stage.name()
                            + " expects it once.", preview ? guarded(engine, () -> diagnostics(engine).repeated(side.repeated(), found)) : List.of());
                    engine.drop(check);
                }
                phase = "stage-" + stage.name();
                checkpoint();
                long limit = Math.min(MAX_ROWS, remaining);
                var made = guarded(engine, () -> step.plan().execute(engine, stage.name(), tables, step.arguments(), limit, joins));
                result = made;
                remaining -= result.rowCount();
                if (stage.kind() == Recipe.StageKind.VALIDATION) {
                    int invalid = Math.toIntExact(tables.get(stage.inputs().getFirst()).rowCount() - result.rowCount());
                    rejected += invalid;
                    if (invalid > 0 && !stage.rejectInvalid()) throw stop("Validation failed", (invalid == 1 ? "1 record does"
                            : invalid + " records do") + " not pass this check.",
                            preview ? guarded(engine, () -> diagnostics(engine).failing(stage, made)) : List.of());
                }
                tables.put(stage.name(), result);
                counts.put(stage.name(), result.rowCount());
                ran.add(step);
                completed++;
            }
            current = null;
            if (target != null) {
                if (!tables.containsKey(target)) throw new IOException("Unknown result");
                return tables.get(target);
            }
            return result;
        }

        private Diagnostics diagnostics(ExecutionEngine engine) { return new Diagnostics(engine, tables, sources, ran, MAX_ROWS); }

        private interface Work<T> { T run() throws IOException; }

        // A native operation can outlast a worker lease. Only the monitor checks the
        // lease while JDBC is blocked. It must finish before the next checkpoint.
        private <T> T guarded(ExecutionEngine engine, Work<T> work) throws IOException {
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
                return work.run();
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
            var joins = new ArrayList<JoinCounts>();
            var buffer = new StringWriter();
            List<List<String>> rows = new ArrayList<>();
            Connector output = recipe == null || target != null && !target.equals(recipe.stages().getLast().name())
                    ? Connector.CSV : recipe.destination();
            try (var engine = open(org, ns)) {
                version = engine.version();
                checkpoint();
                var dataset = prepare(engine, org, ns, sample);
                if (!preview && !ran.isEmpty()) {
                    phase = "diagnostics";
                    guarded(engine, () -> {
                        diagnostics(engine).describe(joins, null);
                        return true;
                    });
                }
                phase = "output";
                checkpoint();
                var schema = dataset.schema();
                int previewChars = 0;
                try (var scan = engine.scan(dataset, preview ? 1 : 128);
                     var sink = preview ? ports.render(buffer, schema, output) : ports.stage(org, ns, run, schema, output,
                             recipe == null ? null : endpoint(recipe.outputConnection()),
                             recipe == null || recipe.outputConnection() == null ? null : recipe.outputConnection().resource())) {
                    RecordBatch batch;
                    while ((batch = scan.nextBatch()) != null) {
                        checkpoint();
                        if (preview && written == resultLimit) { capped = true; break; }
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
                    if (!preview) sink.prepare();
                    checkpoint();
                    if (!preview) {
                        control.beforePublication(read, written);
                        publishing = true;
                    }
                    sink.complete();
                    committed = !preview;
                }
                var origins = new ArrayList<RowOrigin>();
                var issues = new ArrayList<PreviewIssue>();
                if (preview) {
                    phase = "diagnostics";
                    try {
                        guarded(engine, () -> {
                            var diagnostics = diagnostics(engine);
                            diagnostics.describe(joins, issues);
                            return origins.addAll(diagnostics.rows(dataset.name(), resultLimit));
                        });
                    } catch (IOException | IllegalArgumentException failure) {
                        // The rows are complete. Tracing reads the stages again, so a slow preview can run out of time here.
                        issues.add(new PreviewIssue(Severity.WARNING, null, phase.equals("deadline")
                                ? "The preview reached its time limit before the source records behind these rows were traced."
                                : "The source records behind these rows could not be traced.", List.of()));
                    }
                }
                String encoded = null;
                if (preview && !output.charset().equals(StandardCharsets.UTF_8)) {
                    var bytes = output.charset().newEncoder().encode(java.nio.CharBuffer.wrap(buffer.getBuffer()));
                    encoded = StandardCharsets.US_ASCII.decode(Base64.getEncoder().encode(bytes)).toString();
                }
                var result = preview ? new Sample(schema.columns().stream().map(ColumnDefinition::name).toList(),
                        List.copyOf(rows), resultLimit, capped, output.format().equals("CSV") ? buffer.toString() : null, encoded, version, engine.name(),
                        columns, Collections.unmodifiableMap(new LinkedHashMap<>(counts)), output.format(),
                        output.database() ? null : buffer.toString(), skipped, List.copyOf(sources.values()), origins, issues, joins) : null;
                return new Outcome("COMPLETED", committed ? "COMMITTED" : "NOT_STARTED", read, written,
                        rejected, version, null, result, skipped, null, counts, joins);
            } catch (Cancelled e) {
                return new Outcome("CANCELLED", uncertain(e) ? "UNKNOWN" : "NOT_STARTED", read, written,
                        rejected, version, null, null, skipped, null, counts, joins);
            } catch (IOException | RuntimeException e) {
                var line = LOCATION.matcher(Objects.toString(e.getMessage(), ""));
                boolean malformed = phase.equals("input") && line.find();
                boolean located = phase.equals("input") && Objects.toString(e.getMessage(), "").matches("Record [0-9]+: invalid input");
                String issue = located ? e.getMessage().split(":")[0].replace(" ", "-") : malformed ? "csv-line-" + line.group(1) : phase + "-failed";
                if (committed) return new Outcome("COMPLETED", "COMMITTED", read, written, rejected, version, "cleanup-failed", null, skipped, null, counts, joins);
                String destination = publishing || uncertain(e) ? "UNKNOWN" : "NOT_STARTED";
                return new Outcome("FAILED", destination, read, written, malformed || located ? 1 : rejected, version, issue, null, skipped,
                        problem != null && !phase.equals("deadline") ? problem : new PreviewIssue(Severity.ERROR, current, explain(e, output.format()), List.of()), counts, joins);
            } finally {
                for (var source : staged.values()) try { source.close(); } catch (IOException ignored) {}
            }
        }

        /** Says what went wrong without repeating a value. Engine messages can contain one, so they are never shown. */
        private String explain(Exception failure, String format) {
            String message = Objects.toString(failure.getMessage(), "");
            if (failure instanceof java.nio.charset.CharacterCodingException)
                return "A character cannot be read or written with the selected encoding. Check the file and CSV settings.";
            if (phase.startsWith("stage-")) {
                if (message.equals("Join budget exceeded") || message.equals("Generated record limit exceeded"))
                    return "This stage makes too many records" + (preview ? " for a preview" : "") + ". Check the join keys.";
                if (message.contains("division by zero") || message.contains("integer overflow"))
                    return "A calculation divides by zero or gives a number that is too large.";
                return "This stage cannot process the records. Check its calculations and required fields.";
            }
            return switch (phase) {
                case "input" -> message.matches("(?s)Line [0-9]+: .+") ? message + "."
                        : message.matches("Record [0-9]+: invalid input") ? message.split(":")[0] + " cannot be read. Check the format and the reader's settings."
                        : "The records cannot be read with this source's settings.";
                case "compile" -> "The pipeline definition is not valid.";
                case "deadline" -> "The " + (preview ? "preview took longer than 10 seconds. Use fewer records or a simpler query."
                        : "run took longer than two minutes.");
                case "preview-size" -> "The previewed records are too large to show.";
                case "output" -> "The result cannot be written as " + format + ".";
                default -> "The operation could not be completed.";
            };
        }

        private boolean uncertain(Throwable failure) {
            return failure instanceof RecordSink.UncertainRollback ||
                    Arrays.stream(failure.getSuppressed()).anyMatch(this::uncertain);
        }

        /** What a source supplied to a preview. A full run keeps nothing. */
        private final class Taken {
            private final String alias;
            private final TableSchema schema;
            private final List<List<String>> rows = new ArrayList<>();
            private final List<Integer> records = new ArrayList<>();
            private boolean more;
            Taken(String alias, TableSchema schema) { this.alias = alias; this.schema = schema; }
            void add(int record, Object[] row) {
                records.add(record);
                rows.add(Arrays.stream(row).map(cell -> cell == null ? null : ValueNormalizer.toText(cell)).toList());
            }
            SourceSample sample() {
                return new SourceSample(alias, schema.columns().stream().map(ColumnDefinition::name).toList(), rows, records, more);
            }
        }

        /** A sample arrives one record at a time, so a skipped record cannot fall inside a batch. */
        private static int number(RecordSource source, RecordBatch batch, int row) {
            return source.position() - batch.rowCount() + 1 + row;
        }

        private RecordSource limited(RecordSource source, TableSchema schema, Taken taken) {
            return new RecordSource() {
                private int seen;
                @Override public TableSchema schema() { return schema; }
                @Override public void close() { /* process owns the underlying source */ }
                @Override public RecordBatch nextBatch() throws IOException {
                    checkpoint();
                    if (preview && seen == sourceLimit) {
                        // A problem after the limit belongs to a full run. Here it only shows that more follows.
                        try { taken.more = source.nextBatch() != null; }
                        catch (IOException | RuntimeException beyond) { taken.more = true; }
                        capped |= taken.more;
                        return null;
                    }
                    var batch = source.nextBatch();
                    if (batch == null) return null;
                    if (preview && batch.rowCount() > sourceLimit - seen) {
                        var slice = RecordBatch.builder(source.schema(), sourceLimit - seen);
                        for (int i = 0; i < sourceLimit - seen; i++) slice.add(batch.row(i));
                        batch = slice.build();
                    }
                    if (batch.rowCount() > MAX_ROWS - read) {
                        phase = "row-limit";
                        throw new IOException();
                    }
                    read += batch.rowCount();
                    seen += batch.rowCount();
                    if (recipe == null) {
                        for (int i = 0; preview && i < batch.rowCount(); i++) taken.add(number(source, batch, i), batch.row(i));
                        return batch;
                    }
                    var typed = RecordBatch.builder(schema, batch.rowCount());
                    for (int i = 0; i < batch.rowCount(); i++) {
                        var row = new Object[schema.size()];
                        for (int j = 0; j < row.length; j++) {
                            String text = (String) batch.value(i, j);
                            var field = schema.column(j);
                            try { row[j] = text == null ? ValueNormalizer.checkTyped(null, field) : ValueNormalizer.fromText(text, field); }
                            catch (ValueConversionException wrong) {
                                int location = source.recordNumber(batch,i);
                                if (location <= 0) location = read - batch.rowCount() + i + 1;
                                throw stop("Conversion failed", "Record " + location + ", field " + wrong.column() + ": "
                                        + wrong.reason() + ".", List.of());
                            }
                        }
                        typed.add(row);
                        if (preview) taken.add(number(source, batch, i), row);
                    }
                    return typed.build();
                }
            };
        }
    }
}
