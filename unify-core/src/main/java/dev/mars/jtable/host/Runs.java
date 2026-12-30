package dev.mars.jtable.host;

import dev.mars.jtable.definitions.*;
import dev.mars.jtable.host.Configuration.*;
import dev.mars.jtable.host.ConfigurationStore.Session;
import dev.mars.jtable.pipeline.execution.CsvPipeline;
import dev.mars.jtable.pipeline.execution.Recipe;
import dev.mars.jtable.pipeline.execution.Progress;

import dev.mars.jtable.pipeline.execution.Diagnostics.JoinCounts;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.*;

import static dev.mars.jtable.host.AccessPolicy.Action.*;
import static dev.mars.jtable.host.Configuration.*;
import static dev.mars.jtable.host.ConfigurationStore.Lock.*;
import static dev.mars.jtable.definitions.DefinitionKind.*;

public record Runs(Configuration service) {
    public record Run(UUID id, String mode, UUID pipelineId, Integer pipelineVersion, UUID readerId,
                      int readerVersion, Long draftRevision, String actor, String status, boolean cancelRequested,
                      String destination, String engine, String engineVersion, int recordsRead, int recordsWritten,
                      int rejected, String issue, String submittedAt, String startedAt, String endedAt, int skipped,
                      String outputFormat, boolean replaces, String phase, String outputName, String pipelineName,
                      UUID repeatOf, Map<String,Long> stageRows, List<JoinCounts> joins) {}
    public record Filter(UUID pipelineId, String status, Instant from, Instant to) {}
    public record Claim(Scope scope, Actor actor, Run run, UUID token, List<RunParameter> parameters) {}
    public record Preview(UUID id, CsvPipeline.Sample sample) {}

    public Result<Preview> preview(Scope scope, String subject, long revision, String sample) {
        return preview(scope, subject, revision, sample, null, null, null);
    }

    public Result<Preview> preview(Scope scope, String subject, long revision, String sample, String target,
                                   dev.mars.jtable.pipeline.execution.Progress progress, Integer limit) {
        return preview(scope, subject, revision, sample, target, progress, limit, null);
    }

    public Result<Preview> preview(Scope scope, String subject, long revision, String sample, String target,
                                   dev.mars.jtable.pipeline.execution.Progress progress, Integer limit, Integer resultLimit) {
        return preparePreview(scope, subject, revision, limit, resultLimit, null)
                .then(plan -> plan.preview(sample, target, progress));
    }

    public Result<Draft> previewDraft(Scope scope, String subject, long revision, Integer limit) {
        return previewDraft(scope, subject, revision, limit, null);
    }

    public Result<Draft> previewDraft(Scope scope, String subject, long revision, Integer limit, Integer resultLimit) {
        if (resultLimit != null && (resultLimit < 1 || resultLimit > CsvPipeline.MAX_PREVIEW_ROWS)) return invalid("resultLimit");
        if (limit != null && (limit < 1 || limit > CsvPipeline.MAX_PREVIEW_ROWS)) return invalid("limit");
        if (scope.ws() == null || subject == null) return invalid("draft");
        return service.designs().draft(scope, subject).then(draft -> {
            if (draft.revision() != revision) return stale(draft.revision());
            if (revision < 1 || draft.design().readerId() == null) return invalid("reader");
            if (service.pipeline() == null) return Result.unavailable("CSV processor unavailable");
            return Result.ok(draft);
        });
    }

    /** Check current draft permissions before acting on transient preview state. */
    public Result<Boolean> previewAccess(Scope scope) {
        return service.check(scope, SAVE, READ, (tx, policy) ->
                scope.ws() == null ? invalid("workspace") : Result.ok(true));
    }

    public Result<Draft> validateSample(Scope scope, String subject, long revision, String sample) {
        return preparePreview(scope, subject, revision, null, null, null).then(plan -> plan.validate(sample, null));
    }

    public Result<PreviewPlan> preparePreview(Scope scope, String subject, long revision, Integer limit,
                                              Integer resultLimit, List<RunParameter> parameters) {
        return previewDraft(scope, subject, revision, limit, resultLimit).then(draft -> {
            int rows = limit == null ? CsvPipeline.PREVIEW_ROWS : limit;
            try {
                var recipe = RunParameter.apply(draft.design().recipe(), RunParameter.ordered(parameters));
                return Result.ok(new PreviewPlan(scope, draft, recipe, rows, resultLimit == null ? rows : resultLimit));
            } catch (IllegalArgumentException error) {
                return Result.invalid("invalid-parameter", "parameters", error.getMessage());
            }
        });
    }

    /** Keep transient overrides out of the draft and use the same effective recipe for lookup and processing. */
    public final class PreviewPlan {
        private final Scope scope;
        private final Draft draft;
        private final Recipe recipe;
        private final int rows, resultRows;

        private PreviewPlan(Scope scope, Draft draft, Recipe recipe, int rows, int resultRows) {
            this.scope = scope;
            this.draft = draft;
            this.recipe = recipe;
            this.rows = rows;
            this.resultRows = resultRows;
        }

        public List<Recipe.Binding> bindings() { return recipe == null ? List.of() : recipe.bindings(); }

        public boolean sensitive() {
            return draft.design().recipe() != null && draft.design().recipe().requiresSensitiveInputs();
        }

        public Result<Draft> validate(String sample, String binding) {
            if (sensitive()) return Result.invalid("invalid-parameter", "sample", "Use inline records with sensitive parameters.");
            if (binding != null && bindings().stream().noneMatch(b -> b.alias().equals(binding))) return invalid("binding");
            var checked = service.pipeline().preview(sample, recipe, null, binding, CsvPipeline.MAX_PREVIEW_ROWS);
            if (checked.preview() == null) return previewFailure(checked);
            return previewDraft(scope, draft.subject(), draft.revision(), null);
        }

        public Result<Preview> preview(String sample, String target, Progress progress) {
            return process(scope, draft, recipe, sample, target, progress, rows, resultRows);
        }
    }

    private Result<Preview> process(Scope scope, Draft draft, Recipe recipe, String sample, String target,
                                    Progress progress, int limit, int resultLimit) {
        String subject = draft.subject();
        long revision = draft.revision();
        long start = System.nanoTime();
        if (target != null && (recipe == null || recipe.bindings().stream().noneMatch(b -> b.alias().equals(target))
                && recipe.stages().stream().noneMatch(s -> s.name().equals(target)))) return invalid("stage");
        var outcome = service.pipeline().preview(sample, recipe, progress, target, limit, resultLimit);
        // A shared design lock protects the revision and grants through commit. Each preview
        // inserts its own history row, so independent previews need not exclude other readers.
        Result<Run> recorded = service.check(scope, SAVE, READ, (tx, policy) -> {
            var current = tx.draft(scope, subject);
            if (current == null) return missing();
            if (current.revision() != revision) return stale(current.revision());
            var reader = tx.summary(scope.ns(), draft.design().readerId());
            if (reader == null || reader.retired() || reader.kind() != READER_PROVIDER) return invalid("reader");
            if (!Plans.valid(tx, scope, draft.design())) return invalid("recipe");
            return Result.ok(tx.recordPreview(scope, service.actor().id(), draft,
                    (System.nanoTime() - start) / 1_000_000, RunStore.Metrics.of(outcome)));
        });
        boolean sensitive = draft.design().recipe() != null && draft.design().recipe().requiresSensitiveInputs();
        return recorded.then(run -> {
            if (outcome.preview() == null) {
                if (sensitive && !"CANCELLED".equals(outcome.status()))
                    return Result.invalid("invalid-sample", "sample", "Preview failed. Check the sample and runtime parameters.");
                return previewFailure(outcome);
            }
            return Result.ok(new Preview(run.id(), sensitive ? summary(outcome.preview()) : outcome.preview()));
        });
    }

    /** A projection, conversion or origin can reveal a sensitive input even after text substitution. */
    private static CsvPipeline.Sample summary(CsvPipeline.Sample s) {
        var warning = new dev.mars.jtable.pipeline.execution.Diagnostics.PreviewIssue(
                dev.mars.jtable.pipeline.execution.Diagnostics.Severity.WARNING, null,
                "Sensitive parameters used. Only schema and counts are available.", List.of());
        return new CsvPipeline.Sample(s.columns(), List.of(), s.limit(), s.limitReached(), null, null, s.engineVersion(),
                s.engine(), s.lineage(), s.stageRows(), s.format(), null, s.skipped(), List.of(), List.of(),
                List.of(warning), s.joins());
    }

    /** The location is the source or stage that stopped the preview. */
    static <T> Result<T> previewFailure(CsvPipeline.Outcome outcome) {
        if (outcome.status().equals("CANCELLED")) return Result.conflict("preview-cancelled", null);
        var problem = outcome.problem();
        return Result.invalid("invalid-sample", problem.stage() == null ? "sample" : problem.stage(), problem.text());
    }

    public record Lesson(String csv, CsvPipeline.Sample preview) {}

    public record PositionsInput(String csv, String alias, String format) {}

    public Result<Lesson> positionsLesson(Scope scope, PositionsInput input) {
        return service.check(scope, INSPECT, READ, (tx,policy) -> Result.ok(true)).then(allowed -> {
            boolean watch = input == null || (input.csv() == null && input.alias() == null && input.format() == null);
            if (!watch && (input.csv() == null || !"h".equals(input.alias()) || !"JSON".equals(input.format())))
                return invalid("lesson-settings");
            String csv = watch ? CsvPipeline.POSITIONS : input.csv().replace("\r\n","\n");
            if (!CsvPipeline.POSITIONS.equals(csv)) return invalid("lesson-file");
            var outcome = service.pipeline().positionsLesson(csv);
            return outcome.preview() == null ? previewFailure(outcome) : Result.ok(new Lesson(csv,outcome.preview()));
        });
    }

    public Result<Lesson> lesson(Scope scope, String input) {
        return service.check(scope, INSPECT, READ, (tx,policy) -> Result.ok(true)).then(allowed -> {
            String csv = input == null ? CsvPipeline.LESSON : input.replace("\r\n","\n");
            if (!CsvPipeline.LESSON.equals(csv)) return invalid("lesson-file");
            var outcome = service.pipeline().holdingsLesson(csv);
            return outcome.preview() == null ? previewFailure(outcome)
                    : Result.ok(new Lesson(csv,outcome.preview()));
        });
    }

    public Result<Run> submit(Scope scope, UUID key, UUID id, int version) {
        return submit(scope, key, id, version, List.of());
    }

    public Result<Run> submit(Scope scope, UUID key, UUID id, int version, List<RunParameter> supplied) {
        return service.check(scope, EXECUTE, DESIGN, (tx, policy) ->
                enqueue(tx, scope, key, id, version, supplied, null));
    }

    public Result<Run> repeat(Scope scope, UUID original, UUID key, List<RunParameter> supplied) {
        return service.check(scope, EXECUTE, DESIGN, (tx, policy) -> {
            var run = tx.run(scope.ns(), original);
            if (run == null) return missing();
            if (!"EXECUTION".equals(run.mode()) || run.endedAt() == null)
                return Result.conflict("not-repeatable", null);
            return enqueue(tx, scope, key, run.pipelineId(), run.pipelineVersion(), supplied, original);
        });
    }

    private Result<Run> enqueue(Session tx, Scope scope, UUID key, UUID id, int version,
                                List<RunParameter> supplied, UUID repeatOf) {
        if (key == null || id == null || version < 1) return invalid("execution");
        List<RunParameter> parameters;
        try { parameters = RunParameter.ordered(supplied); }
        catch (IllegalArgumentException error) { return invalid("parameters"); }
        var existing = tx.submitted(scope.ns(), service.actor().id(), key, parameters);
        if (existing != null) {
            return Objects.equals(existing.run().repeatOf(), repeatOf) && existing.sameParameters()
                    && existing.run().pipelineId().equals(id) && existing.run().pipelineVersion() == version
                    ? Result.ok(existing.run()) : Result.conflict("submission-key-reused", null);
        }
        return resolve(tx, scope, id, version).then(pin -> {
            try { RunParameter.apply(pin.recipe(), parameters); }
            catch (IllegalArgumentException error) {
                return Result.invalid("invalid-parameter", "parameters", error.getMessage());
            }
            var queued = tx.enqueue(scope, service.actor(), key, pin, parameters, repeatOf);
            return queued == null ? Result.unavailable("Sensitive input capacity reached") : Result.ok(queued);
        });
    }

    static Result<Version> resolve(Session tx, Scope scope, UUID id, int version) {
        var ns = new NamespaceId(scope.ns());
        var definition = tx.summary(scope.ns(), id);
        if (definition == null) return missing();
        if (definition.retired() || definition.kind() != PIPELINE) return invalid("pipeline");
        return tx.load(ns, new VersionRef(definition.id(), version)).then(stored -> {
            if (stored.dependencies().isEmpty()) return invalid("reader");
            var versioned = Designs.describe(stored);
            var design = new Design(versioned.name(), versioned.description(), versioned.readerId(),
                    versioned.readerVersion(), versioned.recipe());
            if (!Plans.valid(tx, scope, design) || !Plans.pins(design).equals(stored.dependencies()))
                return invalid("recipe");
            return Result.ok(versioned);
        });
    }

    public Result<Run> get(Scope scope, UUID id) {
        return service.check(scope, VIEW_HISTORY, READ, (tx, policy) -> {
            var run = tx.run(scope.ns(), id);
            return run == null ? missing() : Result.ok(run);
        });
    }

    public Result<List<Run>> history(Scope scope, int limit, UUID before, UUID pipelineId,
                                     String status, String from, String to) {
        return service.check(scope, VIEW_HISTORY, READ, (tx, policy) -> {
            if (limit < 1 || limit > 100) return invalid("limit");
            if (before != null && tx.run(scope.ns(), before) == null) return invalid("before");
            if (status != null && !Set.of("QUEUED","RUNNING","CANCELLED","FAILED","COMPLETED","ABANDONED").contains(status))
                return invalid("status");
            Instant start, end;
            try { start = from == null ? null : Instant.parse(from); }
            catch (DateTimeParseException e) { return invalid("from"); }
            try { end = to == null ? null : Instant.parse(to); }
            catch (DateTimeParseException e) { return invalid("to"); }
            if (start != null && end != null && !start.isBefore(end)) return invalid("to");
            return Result.ok(tx.history(scope.ns(), limit, before, new Filter(pipelineId, status, start, end)));
        });
    }

    public Result<Run> cancel(Scope scope, UUID id) {
        return service.check(scope, EXECUTE, DESIGN, (tx, policy) -> {
            var current = tx.run(scope.ns(), id);
            if (current == null) return missing();
            var result = tx.cancel(scope.ns(), id);
            return result == null ? Result.conflict("cannot-cancel", null) : Result.ok(result);
        });
    }
}
