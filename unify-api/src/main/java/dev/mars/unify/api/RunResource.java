package dev.mars.unify.api;

import dev.mars.jtable.definitions.Result;
import dev.mars.jtable.host.Configuration;
import dev.mars.jtable.host.Configuration.Scope;
import dev.mars.jtable.host.Runs;
import dev.mars.jtable.host.Runs.Run;
import dev.mars.jtable.host.RunParameter;
import io.quarkus.security.Authenticated;
import jakarta.enterprise.context.RequestScoped;
import jakarta.enterprise.inject.Instance;
import jakarta.inject.Inject;
import jakarta.ws.rs.*;
import jakarta.ws.rs.core.Context;
import jakarta.ws.rs.core.HttpHeaders;
import jakarta.ws.rs.core.SecurityContext;
import jakarta.ws.rs.core.Response;
import jakarta.ws.rs.core.StreamingOutput;
import org.eclipse.microprofile.jwt.JsonWebToken;
import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.media.Content;
import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.eclipse.microprofile.openapi.annotations.responses.APIResponse;
import org.eclipse.microprofile.openapi.annotations.security.SecurityRequirement;
import tools.jackson.databind.ObjectMapper;

import java.net.URI;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.LinkedHashMap;
import java.util.UUID;

@RequestScoped
@Authenticated
@SecurityRequirement(name = "bearer")
@Produces("application/json")
@Consumes("application/json")
@APIResponse(responseCode = "default", description = "Authentication, scope, validation, conflict or service error",
        content = @Content(mediaType = Problem.MEDIA, schema = @Schema(implementation = Problem.class)))
@Path("/api/v1/orgs/{org}/namespaces/{ns}")
public class RunResource {
    @Inject Instance<Configuration> caller;
    @Inject ObjectMapper mapper;
    @Inject JsonWebToken token;
    @Inject RunningPreviews previews;
    @Inject DesignSamples samples;
    @Context HttpHeaders headers;

    private String session() {
        var cookie = headers.getCookies().get(DesignSamples.COOKIE);
        return cookie == null ? null : cookie.getValue();
    }

    @PathParam("org") UUID org;
    @PathParam("ns") UUID ns;

    public record PreviewInput(String subject, long revision, String sample,
            @Schema(minimum = "1", maximum = "1000", description = "Rows per input. Defaults to 5.")
            Integer limit, UUID sampleId,
            @Schema(minimum = "1", maximum = "1000", description = "Maximum rows in the result and download. Defaults to the input limit.")
            Integer resultLimit,
            @Schema(description = "Session handles by binding alias. Use instead of sample or sampleId.")
            Map<String, UUID> sampleIds,
            @Schema(description = "Runtime values for this preview. Sensitive inputs require inline samples and return only schema and counts.")
            List<RunParameter> parameters) {}
    public record ExecutionInput(UUID submissionKey, UUID pipelineId, int version,
            @Schema(description = "Overrides by source or stage alias and name. Supply every sensitive value on each submission. Other parameters may use saved defaults or SQL NULL.")
            List<RunParameter> parameters) {}

    private Scope scope() { return new Scope(org, ns, null); }

    public record SampleInput(String subject, long revision, String sample,
            @Schema(description = "Reload only this source alias. Omit for a whole-draft sample.")
            String binding,
            @Schema(description = "Non-secret source parameters. Use the same effective values for preview.")
            List<RunParameter> parameters) {}
    public record SampleHandle(UUID id, long revision) {}

    @POST @Path("workspaces/{ws}/samples")
    @Operation(operationId = "supplySample", description = "Validate inline sample text for this draft. Keep the session cookie to use the returned handle.")
    @APIResponse(responseCode = "201", description = "Accepted in memory for this workspace session",
            content = @Content(schema = @Schema(implementation = SampleHandle.class)))
    public Response supply(@PathParam("ws") UUID workspace, SampleInput body,
                           @Context SecurityContext security) {
        if (body == null) return Problem.response(400, "missing-body", "A request body is required");
        var scope = new Scope(org, ns, workspace);
        var service = caller.get();
        var prepared = service.runs().preparePreview(scope, body.subject(), body.revision(), null, null, body.parameters());
        if (!prepared.isOk()) return Responses.send(prepared);
        var plan = prepared.orElseThrow();
        if (plan.sensitive()) return Responses.send(Result.invalid("invalid-parameter", "sample", "Use inline records with sensitive parameters."));
        var binding = body.binding();
        if (body.parameters() != null && body.parameters().stream().anyMatch(p ->
                binding != null ? !binding.equals(p.stage()) : plan.bindings().stream().noneMatch(b -> b.alias().equals(p.stage()))))
            return Responses.send(Result.invalid("invalid-parameter", "parameters", "Supply only source parameters for this sample"));
        String text = body.sample();
        if (binding != null && text != null && plan.bindings().size() > 1)
            text = mapper.writeValueAsString(Map.of(binding, text));
        var valid = plan.validate(text, binding);
        if (!valid.isOk()) return Responses.send(valid);
        var owner = DesignSamples.Owner.of(scope, service.actor().id(), body.subject(), body.revision(), binding, plan);
        var handle = samples.put(owner, session(), body.sample());
        String cookie = DesignSamples.COOKIE + "=" + handle.session()
                + "; Path=/api/v1; HttpOnly; SameSite=Strict" + (security.isSecure() ? "; Secure" : "");
        return Response.status(201).entity(new SampleHandle(handle.id(), body.revision()))
                .header("Set-Cookie", cookie).header("Cache-Control", "no-store").build();
    }

    @DELETE @Path("workspaces/{ws}/samples")
    @Produces({"application/json", Problem.MEDIA})
    @Operation(operationId = "clearSamples")
    @APIResponse(responseCode = "204", description = "Discard this caller's samples in this workspace session")
    public Response clearSamples(@PathParam("ws") UUID workspace) {
        var scope = new Scope(org, ns, workspace);
        var service = caller.get();
        var access = service.runs().previewAccess(scope);
        if (!access.isOk()) return Responses.send(access);
        samples.clear(scope, service.actor().id(), session());
        return Response.noContent().build();
    }

    private record Resolved(Runs.PreviewPlan plan, String text) {}

    private Result<Resolved> resolveSample(Configuration service, Scope scope, String subject, long revision,
                                           String inline, UUID id, Map<String, UUID> ids, List<RunParameter> parameters,
                                           Integer limit, Integer resultLimit) {
        return service.runs().preparePreview(scope, subject, revision, limit, resultLimit, parameters).then(plan -> {
            // OpenAPI Generator sends an empty map when the caller uses inline text or a single handle.
            boolean byBinding = ids != null && !ids.isEmpty();
            if (id == null && !byBinding) return Result.ok(new Resolved(plan, inline));
            if (plan.sensitive()) return Result.invalid("invalid-parameter", "sample", "Use inline records with sensitive parameters.");
            if (inline != null || id != null && byBinding)
                return Result.invalid("invalid-field", "sample", "Choose one of sample, sampleId or sampleIds");
            var actor = service.actor().id();
            var cookie = session();
            if (id != null) {
                var owner = DesignSamples.Owner.of(scope, actor, subject, revision, null, plan);
                var sample = samples.get(owner, cookie, id);
                return sample == null ? Result.invalid("not-found", "sampleId", "Sample unavailable")
                        : Result.ok(new Resolved(plan, sample));
            }
            var bindings = plan.bindings();
            if (ids.size() > bindings.size() || ids.containsValue(null)
                    || !bindings.stream().map(b -> b.alias()).toList().containsAll(ids.keySet()))
                return Result.invalid("invalid-field", "sampleIds", "Check the input aliases and sample handles");
            var texts = new LinkedHashMap<String,String>();
            for (var entry : ids.entrySet()) {
                var owner = DesignSamples.Owner.of(scope, actor, subject, revision, entry.getKey(), plan);
                var sample = samples.get(owner, cookie, entry.getValue());
                if (sample == null) return Result.invalid("not-found", "sampleIds", "Sample unavailable");
                texts.put(entry.getKey(), sample);
            }
            String text = bindings.size() == 1 ? texts.values().iterator().next() : mapper.writeValueAsString(texts);
            return Result.ok(new Resolved(plan, text));
        });
    }

    @POST @Path("workspaces/{ws}/previews")
    @Operation(operationId = "previewCsv")
    @APIResponse(responseCode = "200", description = "Bounded CSV preview and prepared download",
            content = @Content(schema = @Schema(implementation = Runs.Preview.class)))
    public Response preview(@PathParam("ws") UUID workspace, PreviewInput body) {
        if (body == null) return Problem.response(400, "missing-body", "A request body is required");
        var scope = new Scope(org, ns, workspace);
        var service = caller.get();
        var sample = resolveSample(service, scope, body.subject(), body.revision(), body.sample(), body.sampleId(),
                body.sampleIds(), body.parameters(), body.limit(), body.resultLimit());
        return Responses.send(sample.then(value -> value.plan().preview(value.text(), null, null)));
    }

    @POST @Path("lessons/positions")
    @Operation(operationId = "positionsLesson")
    @APIResponse(responseCode = "200", description = "Isolated first pipeline exercise with typed JSON preview",
            content = @Content(schema = @Schema(implementation = Runs.Lesson.class)))
    public Response positionsLesson(Runs.PositionsInput input) {
        return Responses.send(caller.get().runs().positionsLesson(scope(), input));
    }

    public record LessonInput(String csv) {}

    @POST @Path("lessons/holdings")
    @Operation(operationId = "holdingsLesson")
    @APIResponse(responseCode = "200", description = "Isolated lesson fixture and prepared output",
            content = @Content(schema = @Schema(implementation = Runs.Lesson.class)))
    public Response lesson(LessonInput input) {
        return Responses.send(caller.get().runs().lesson(scope(), input == null ? null : input.csv()));
    }

    /** The caller chooses {@code id}, so that it can cancel the preview before the first event arrives. */
    public record StagePreview(String subject, long revision, String sample, String target, UUID id,
            @Schema(minimum = "1", maximum = "1000", description = "Rows per input. Defaults to 5.")
            Integer limit, UUID sampleId,
            @Schema(minimum = "1", maximum = "1000", description = "Maximum rows in the result and download. Defaults to the input limit.")
            Integer resultLimit,
            @Schema(description = "Session handles for the bindings needed by the target. Use instead of sample or sampleId.")
            Map<String, UUID> sampleIds,
            @Schema(description = "Runtime values for this preview. Sensitive inputs require inline samples and return only schema and counts.")
            List<RunParameter> parameters) {}

    /**
     * Previews that this instance is running. A proxy can keep a stream open after its reader has gone, so closing the
     * stream is not enough to stop a preview. The injected proxy forwards methods but not fields, so the map stays private.
     */
    @jakarta.enterprise.context.ApplicationScoped
    public static class RunningPreviews {
        private record Key(Scope scope, String caller, UUID id) {}
        private final java.util.concurrent.ConcurrentMap<Key, dev.mars.jtable.pipeline.execution.Progress> running =
                new java.util.concurrent.ConcurrentHashMap<>();

        boolean start(Key key, dev.mars.jtable.pipeline.execution.Progress progress) { return running.putIfAbsent(key, progress) == null; }
        void finish(Key key, dev.mars.jtable.pipeline.execution.Progress progress) { running.remove(key, progress); }

        boolean cancel(Key key) {
            var progress = running.get(key);
            if (progress != null) progress.cancel();
            return progress != null;
        }
    }

    @POST @Path("workspaces/{ws}/previews/{id}/cancel")
    @Produces({"application/json", Problem.MEDIA})
    @Operation(operationId = "cancelPreview")
    @APIResponse(responseCode = "204", description = "The preview stops at its next check")
    public Response cancelPreview(@PathParam("ws") UUID workspace, @PathParam("id") UUID id) {
        var scope = new Scope(org, ns, workspace);
        var service = caller.get();
        var access = service.runs().previewAccess(scope);
        if (!access.isOk()) return Responses.send(access);
        return previews.cancel(new RunningPreviews.Key(scope, service.actor().id(), id)) ? Response.noContent().build()
                : Problem.response(404, "not-found", "This preview is not running here");
    }

    @POST @Path("workspaces/{ws}/preview-events")
    @Produces("text/event-stream")
    @Operation(operationId = "previewEvents")
    @APIResponse(responseCode = "200", description = "Progress followed by the bounded preview or a problem",
            content = @Content(mediaType = "text/event-stream", schema = @Schema(implementation = String.class)))
    public Response previewEvents(@PathParam("ws") UUID workspace, StagePreview body) {
        if (body == null) return Problem.response(400, "missing-body", "A request body is required");
        var scope = new Scope(org, ns, workspace);
        var service = caller.get();
        var sample = resolveSample(service, scope, body.subject(), body.revision(), body.sample(), body.sampleId(),
                body.sampleIds(), body.parameters(), body.limit(), body.resultLimit());
        if (!sample.isOk()) return Responses.send(sample);
        long expiry = token.getExpirationTime();
        var key = new RunningPreviews.Key(scope, service.actor().id(), body.id() == null ? UUID.randomUUID() : body.id());
        StreamingOutput stream = out -> {
            var latest = new java.util.concurrent.atomic.AtomicReference<dev.mars.jtable.pipeline.execution.Progress.Snapshot>();
            try (var progress = new dev.mars.jtable.pipeline.execution.Progress(java.time.Duration.ofMillis(100),latest::set)) {
                if (!previews.start(key,progress)) {
                    try (var problem = Problem.response(409,"preview-running","A preview with this ID is already running")) {
                        send(out,"problem",problem.getEntity());
                    }
                    return;
                }
                var resolved = sample.orElseThrow();
                var task = new java.util.concurrent.FutureTask<>(() ->
                        resolved.plan().preview(resolved.text(), body.target(), progress));
                try {
                    send(out,"progress",new dev.mars.jtable.pipeline.execution.Progress.Snapshot("starting",null,0,0,0,0,0,0));
                    Thread.startVirtualThread(task);
                    while (Instant.now().getEpochSecond() < expiry) {
                        try {
                            var result = task.get(150,java.util.concurrent.TimeUnit.MILLISECONDS);
                            if (Instant.now().getEpochSecond() >= expiry) return;
                            if (result.isOk()) send(out,"preview",result.orElseThrow());
                            else try (var problem = Responses.send(result)) { send(out,"problem",problem.getEntity()); }
                            return;
                        } catch (java.util.concurrent.TimeoutException pending) {
                            var value = latest.get();
                            if (value != null) send(out,"progress",value);
                            else { out.write(": waiting\n\n".getBytes(java.nio.charset.StandardCharsets.UTF_8)); out.flush(); }
                        }
                    }
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                } catch (java.util.concurrent.ExecutionException e) {
                    throw new java.io.IOException("Preview unavailable");
                } finally {
                    previews.finish(key,progress);
                    progress.cancel();
                }
            }
        };
        // Some proxies hold a response back until it is complete unless they are told not to.
        return Response.ok(stream).type("text/event-stream").header("Cache-Control","no-store").header("X-Accel-Buffering","no").build();
    }

    private void send(java.io.OutputStream out, String event, Object payload) throws java.io.IOException {
        out.write(("data: " + mapper.writeValueAsString(java.util.Map.of(event,payload)) + "\n\n")
                .getBytes(java.nio.charset.StandardCharsets.UTF_8));
        out.flush();
    }

    @POST @Path("executions")
    @Operation(operationId = "submitExecution", description = "Run a saved version with typed parameters. Retries must reuse the same key, version and overrides.")
    @APIResponse(responseCode = "409", description = "Submission key reused for a different request",
            content = @Content(mediaType = Problem.MEDIA, schema = @Schema(implementation = Problem.class)))
    @APIResponse(responseCode = "422", description = "Invalid pipeline, dependency or parameter",
            content = @Content(mediaType = Problem.MEDIA, schema = @Schema(implementation = Problem.class)))
    @APIResponse(responseCode = "202", description = "Durable execution or its original submission",
            content = @Content(schema = @Schema(implementation = Run.class)))
    public Response submit(ExecutionInput body) {
        if (body == null) return Problem.response(400, "missing-body", "A request body is required");
        return accepted(caller.get().runs().submit(scope(), body.submissionKey(), body.pipelineId(), body.version(), body.parameters()));
    }

    public record RepeatInput(UUID submissionKey,
            @Schema(description = "Supply fresh values for all sensitive declarations. Previous values are never replayed.")
            List<RunParameter> parameters) {}

    @POST @Path("runs/{id}/repeat")
    @Operation(operationId = "repeatRun", description = "Submit a terminal execution's pinned version with fresh overrides. Omitted values use the saved defaults.")
    @APIResponse(responseCode = "202", description = "New execution or the same repeat request retried",
            content = @Content(schema = @Schema(implementation = Run.class)))
    @APIResponse(responseCode = "409", description = "Run is not repeatable or submission key is already in use",
            content = @Content(mediaType = Problem.MEDIA, schema = @Schema(implementation = Problem.class)))
    public Response repeat(@PathParam("id") UUID id, RepeatInput body) {
        if (body == null) return Problem.response(400, "missing-body", "A request body is required");
        return accepted(caller.get().runs().repeat(scope(), id, body.submissionKey(), body.parameters()));
    }

    private Response accepted(Result<Run> result) {
        if (!result.isOk()) return Responses.send(result);
        var run = result.orElseThrow();
        var location = URI.create("/api/v1/orgs/" + org + "/namespaces/" + ns + "/runs/" + run.id());
        return Response.accepted(run).location(location).build();
    }

    @GET @Path("runs")
    @Operation(operationId = "runHistory", description = "Filter by pipeline, status and ISO 8601 submission instants. From is inclusive and to is exclusive.")
    @APIResponse(responseCode = "200", description = "Namespace history, newest first",
            content = @Content(schema = @Schema(implementation = Run[].class)))
    public Response history(@QueryParam("limit") @DefaultValue("25") int limit, @QueryParam("before") UUID before,
                            @QueryParam("pipelineId") UUID pipelineId, @QueryParam("status") String status,
                            @QueryParam("from") String from, @QueryParam("to") String to) {
        return Responses.send(caller.get().runs().history(scope(), limit, before, pipelineId, status, from, to));
    }

    @GET @Path("runs/{id}")
    @Operation(operationId = "getRun")
    @APIResponse(responseCode = "200", description = "Current status and destination outcome",
            content = @Content(schema = @Schema(implementation = Run.class)))
    public Response get(@PathParam("id") UUID id) {
        return Responses.send(caller.get().runs().get(scope(), id));
    }

    @POST @Path("runs/{id}/cancel")
    @Operation(operationId = "cancelRun")
    @APIResponse(responseCode = "200", description = "Cancellation acknowledgement",
            content = @Content(schema = @Schema(implementation = Run.class)))
    public Response cancel(@PathParam("id") UUID id) {
        return Responses.send(caller.get().runs().cancel(scope(), id));
    }

    @GET @Path("runs/{id}/events")
    @Produces("text/event-stream")
    @Operation(operationId = "runEvents")
    @APIResponse(responseCode = "200", description = "Finite stream of run snapshots. Reconnect after reading status.",
            content = @Content(mediaType = "text/event-stream", schema = @Schema(implementation = String.class)))
    public Response events(@PathParam("id") UUID id) {
        Runs runs = caller.get().runs();
        Scope scope = scope();
        var first = runs.get(scope, id);
        if (!first.isOk()) return Responses.send(first);
        long expiration = token.getExpirationTime();
        StreamingOutput stream = out -> {
            var current = first;
            for (int i = 0; i < 40 && current.isOk() && Instant.now().getEpochSecond() < expiration; i++) {
                var run = current.orElseThrow();
                out.write(("data: " + mapper.writeValueAsString(run) + "\n\n")
                        .getBytes(java.nio.charset.StandardCharsets.UTF_8));
                out.flush();
                if (run.endedAt() != null) return;
                try { Thread.sleep(500); }
                catch (InterruptedException e) { Thread.currentThread().interrupt(); return; }
                current = runs.get(scope, id);
            }
        };
        return Response.ok(stream).type("text/event-stream").build();
    }
}
