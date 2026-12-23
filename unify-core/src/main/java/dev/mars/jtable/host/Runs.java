package dev.mars.jtable.host;

import dev.mars.jtable.definitions.*;
import dev.mars.jtable.host.Configuration.*;
import dev.mars.jtable.host.ConfigurationStore.Session;
import dev.mars.jtable.pipeline.execution.CsvPipeline;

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
                      String outputFormat, boolean replaces, String phase, String outputName) {}
    public record Claim(Scope scope, Actor actor, Run run, UUID token) {}
    public record Preview(UUID id, CsvPipeline.Sample sample) {}

    public Result<Preview> preview(Scope scope, String subject, long revision, String sample) {
        return preview(scope, subject, revision, sample, null, null);
    }

    public Result<Preview> preview(Scope scope, String subject, long revision, String sample, String target,
                                   dev.mars.jtable.pipeline.execution.Progress progress) {
        if (scope.ws() == null || subject == null) return invalid("draft");
        return service.designs().draft(scope, subject).then(draft -> {
            if (draft.revision() != revision) return stale(draft.revision());
            if (revision < 1 || draft.design().readerId() == null) return invalid("reader");
            if (service.pipeline() == null) return Result.unavailable("CSV processor unavailable");
            long start = System.nanoTime();
            var recipe = draft.design().recipe();
            if (target != null && (recipe == null || recipe.bindings().stream().noneMatch(b -> b.alias().equals(target))
                    && recipe.stages().stream().noneMatch(s -> s.name().equals(target)))) return invalid("stage");
            var outcome = service.pipeline().preview(sample, recipe, progress, target);
            // Recheck access and the exact revision after processing. Only metadata enters the transaction.
            Result<Run> recorded = service.check(scope, SAVE, DESIGN, (tx, policy) -> {
                var current = tx.draft(scope, subject);
                if (current == null) return missing();
                if (current.revision() != revision) return stale(current.revision());
                var reader = tx.summary(scope.ns(), draft.design().readerId());
                if (reader == null || reader.retired() || reader.kind() != READER_PROVIDER) return invalid("reader");
                if (!Plans.valid(tx, scope, draft.design())) return invalid("recipe");
                return Result.ok(tx.recordPreview(scope, service.actor().id(), draft,
                        (System.nanoTime() - start) / 1_000_000, RunStore.Metrics.of(outcome)));
            });
            return recorded.then(run -> outcome.preview() == null ? previewFailure(outcome)
                    : Result.ok(new Preview(run.id(), outcome.preview())));
        });
    }

    /** The location is the source or stage that stopped the preview. */
    static <T> Result<T> previewFailure(CsvPipeline.Outcome outcome) {
        if (outcome.status().equals("CANCELLED")) return Result.conflict("preview-cancelled", null);
        var problem = outcome.problem();
        return Result.invalid("invalid-sample", problem.stage() == null ? "sample" : problem.stage(), problem.text());
    }

    public record Lesson(String csv, CsvPipeline.Sample preview) {}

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
        return service.check(scope, EXECUTE, DESIGN, (tx, policy) -> {
            if (key == null || id == null || version < 1) return invalid("execution");
            var existing = tx.submitted(scope.ns(), service.actor().id(), key);
            if (existing != null) {
                return existing.pipelineId().equals(id) && existing.pipelineVersion() == version
                        ? Result.ok(existing) : Result.conflict("submission-key-reused", null);
            }
            return resolve(tx, scope, id, version).map(pin -> tx.enqueue(scope, service.actor(), key, pin));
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

    public Result<List<Run>> history(Scope scope, int limit, UUID before) {
        return service.check(scope, VIEW_HISTORY, READ, (tx, policy) -> {
            if (limit < 1 || limit > 100) return invalid("limit");
            if (before != null && tx.run(scope.ns(), before) == null) return invalid("before");
            return Result.ok(tx.history(scope.ns(), limit, before));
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
