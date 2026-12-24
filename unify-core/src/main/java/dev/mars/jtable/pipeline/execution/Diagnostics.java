package dev.mars.jtable.pipeline.execution;

import com.fasterxml.jackson.annotation.JsonInclude;
import dev.mars.jtable.io.common.engine.*;
import dev.mars.jtable.pipeline.execution.Recipe.Binding;
import dev.mars.jtable.pipeline.execution.Recipe.StageKind;
import dev.mars.jtable.sql.PortableSql;
import dev.mars.jtable.sql.PortableSql.*;

import java.io.IOException;
import java.util.*;

/**
 * Explains one preview while the engine still holds every stage result: the source records behind each row, how joins
 * matched and what a check removed. It reads results and never changes them.
 */
public final class Diagnostics {
    /** Source records named for one join side or one check. The counts always cover every record. */
    static final int SHOWN = 20;

    public enum Severity { ERROR, WARNING }

    /** The sample records that a source supplied, as text after conversion, with their numbers in the sample. */
    public record SourceSample(String alias, List<String> columns, List<List<String>> rows, List<Integer> records, boolean capped) {}
    /** Record numbers count from 1 and leave out the header. */
    public record SourceRecords(String alias, List<Integer> records) {}
    /** The source records behind one result row. {@code partial} means that there can be more. */
    public record RowOrigin(List<SourceRecords> sources, boolean partial) {}
    /** A stage or source that needs attention. The message can name a field but never repeats a value. */
    public record PreviewIssue(Severity severity, @JsonInclude(JsonInclude.Include.NON_NULL) String stage, String message,
                               List<SourceRecords> records) {
        /** The message with its source records, for a place that shows text alone. */
        public String text() {
            return records.isEmpty() ? message : message + " Source records: " + String.join("; ", records.stream().map(source ->
                    source.alias() + " " + String.join(", ", source.records().stream().map(String::valueOf).toList())).toList()) + ".";
        }
    }
    /** {@code reported} counts the unmatched records that the issues explain. Unused lookup records are not a problem. */
    public record JoinCounts(String stage, String left, int leftRecords, int leftUnmatched,
                             String right, int rightRecords, int rightUnmatched, int reported) {}

    private record Origin(SortedMap<String, SortedSet<Integer>> sources, boolean partial) {}

    private final ExecutionEngine engine;
    private final Map<String, DatasetHandle> tables;
    private final Map<String, SourceSample> sources;
    private final Map<String, RecipePlan.Step> steps = new LinkedHashMap<>();
    private final Map<String, Map<Integer, Trace>> traces = new HashMap<>();
    private final Map<String, Map<Integer, Origin>> origins = new HashMap<>();
    private final long budget;

    /** {@code steps} are the stages that ran, in order. */
    Diagnostics(ExecutionEngine engine, Map<String, DatasetHandle> tables, Map<String, SourceSample> sources,
                List<RecipePlan.Step> steps, long budget) {
        this.engine = engine;
        this.tables = tables;
        this.sources = sources;
        this.budget = budget;
        for (var step : steps) this.steps.put(step.stage().name(), step);
    }

    List<RowOrigin> rows(String result, int limit) throws IOException {
        var records = PortableSql.records(engine, tables.get(result), limit);
        load(result, records);
        return records.stream().map(record -> {
            var origin = origin(result, record);
            return new RowOrigin(list(origin.sources()), origin.partial());
        }).toList();
    }

    /** The distinct source records behind some records of one result. */
    List<SourceRecords> records(String result, Collection<Integer> records) throws IOException {
        load(result, records);
        return merge(records.stream().map(record -> origin(result, record)).toList());
    }

    /** The source records that share a repeated key. */
    List<SourceRecords> repeated(PortableSql.Plan keys, DatasetHandle found) throws IOException {
        return linked(keys.trace(engine, tables, List.of(), PortableSql.records(engine, found, 1)));
    }

    private List<SourceRecords> linked(List<Trace> traces) throws IOException {
        var links = new LinkedHashMap<String, Set<Integer>>();
        for (var trace : traces) for (var link : trace.links()) links.computeIfAbsent(link.input(), k -> new TreeSet<>()).add(link.record());
        var found = new ArrayList<Origin>();
        for (var entry : links.entrySet()) {
            load(entry.getKey(), entry.getValue());
            for (int record : entry.getValue()) found.add(origin(entry.getKey(), record));
        }
        return merge(found);
    }

    /** Traces every stage on the way back to the sources, one query per stage and set of records. */
    private void load(String result, Collection<Integer> records) throws IOException {
        var step = steps.get(result);
        if (step == null) return;
        var known = traces.computeIfAbsent(result, k -> new HashMap<>());
        var missing = records.stream().filter(record -> !known.containsKey(record)).distinct().toList();
        if (missing.isEmpty()) return;
        var needed = new LinkedHashMap<String, Set<Integer>>();
        for (var trace : step.plan().trace(engine, tables, step.arguments(), missing)) {
            known.put(trace.record(), trace);
            for (var link : trace.links()) needed.computeIfAbsent(link.input(), k -> new TreeSet<>()).add(link.record());
        }
        for (var entry : needed.entrySet()) load(entry.getKey(), entry.getValue());
    }

    private Origin origin(String result, int record) {
        var known = origins.computeIfAbsent(result, k -> new HashMap<>());
        var held = known.get(record);
        if (held != null) return held;
        var found = new TreeMap<String, SortedSet<Integer>>();
        boolean partial = false;
        var source = sources.get(result);
        if (source != null) found.put(result, new TreeSet<>(Set.of(source.records().get(record - 1))));
        else {
            var trace = traces.get(result).get(record);
            // A total over no records has a row but no source.
            for (var link : trace == null ? Set.<Link>of() : trace.links()) {
                var input = origin(link.input(), link.record());
                input.sources().forEach((alias, records) -> found.computeIfAbsent(alias, k -> new TreeSet<>()).addAll(records));
                partial |= input.partial();
            }
            partial |= trace == null || trace.partial();
        }
        var origin = new Origin(found, partial);
        known.put(record, origin);
        return origin;
    }

    private List<SourceRecords> merge(List<Origin> found) {
        var all = new TreeMap<String, SortedSet<Integer>>();
        for (var origin : found) origin.sources().forEach((alias, records) -> all.computeIfAbsent(alias, k -> new TreeSet<>()).addAll(records));
        return list(all);
    }

    /** In the order in which the pipeline declares its sources. */
    private List<SourceRecords> list(Map<String, SortedSet<Integer>> found) {
        return sources.keySet().stream().filter(found::containsKey).map(alias -> new SourceRecords(alias, List.copyOf(found.get(alias)))).toList();
    }

    /** Executions request counts only. Only a preview collects issue details and traces source rows. */
    void describe(List<JoinCounts> joins, List<PreviewIssue> issues) throws IOException {
        for (var step : steps.values()) {
            var stage = step.stage();
            for (var match : step.plan().matches(engine, tables, step.arguments(), budget, issues == null ? 0 : SHOWN)) {
                var left = match.left();
                var right = match.right();
                // An inner join loses records on both sides. The left side is the one that the author started from.
                boolean lefts = match.keepsLeft() || !match.keepsRight();
                joins.add(new JoinCounts(stage.name(), name(left), left.records(), left.unmatched(), name(right), right.records(), right.unmatched(),
                        (lefts ? left.unmatched() : 0) + (match.keepsRight() ? right.unmatched() : 0)));
                if (issues == null) continue;
                if (left.unmatched() > 0 && lefts) issues.add(unmatched(stage.name(), left, right, match.keepsLeft()));
                if (right.unmatched() > 0 && match.keepsRight()) issues.add(unmatched(stage.name(), right, left, true));
            }
            if (issues != null && stage.kind() == StageKind.VALIDATION && stage.rejectInvalid()) {
                var input = tables.get(stage.inputs().getFirst());
                var result = tables.get(stage.name());
                int count = Math.toIntExact(input.rowCount() - result.rowCount());
                if (count > 0) issues.add(new PreviewIssue(Severity.WARNING, stage.name(),
                        (count == 1 ? "1 record does" : count + " records do") + " not pass this check and " + (count == 1 ? "is" : "are") + " left out.",
                        failing(stage, result)));
            }
        }
    }

    /** The source records behind the records that a check removed. */
    List<SourceRecords> failing(Recipe.Stage stage, DatasetHandle result) throws IOException {
        var input = stage.inputs().getFirst();
        return records(input, PortableSql.removed(engine, tables.get(input), result, SHOWN));
    }

    private PreviewIssue unmatched(String stage, Side side, Side other, boolean kept) throws IOException {
        String text = side.unmatched() + " of " + side.records() + " " + name(side) + (side.records() == 1 ? " record" : " records")
                + (side.unmatched() == 1 ? " has" : " have") + " no match in " + name(other) + ". "
                + (kept ? "The join keeps " + (side.unmatched() == 1 ? "it" : "them") + " with empty " + name(other) + " fields."
                : "The join leaves " + (side.unmatched() == 1 ? "it" : "them") + " out.");
        var capped = new TreeSet<String>();
        for (var input : other.inputs()) capped(input, capped);
        if (!capped.isEmpty()) text += " This can change in a full run, because the preview read only part of " + String.join(" and ", capped) + ".";
        return new PreviewIssue(Severity.WARNING, stage, text, linked(side.first()));
    }

    private void capped(String input, Set<String> found) {
        var source = sources.get(input);
        if (source != null) { if (source.capped()) found.add(input); }
        else for (var next : steps.get(input).stage().inputs()) capped(next, found);
    }

    private static String name(Side side) { return String.join(" + ", side.inputs()); }

    /** The names of the fields that a source declares, for a message. */
    static String fields(Binding binding) { return String.join(", ", binding.fields().stream().map(Recipe.Field::name).toList()); }
}
