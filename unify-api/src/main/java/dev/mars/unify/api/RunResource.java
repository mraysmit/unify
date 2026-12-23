package dev.mars.unify.api;

import dev.mars.jtable.definitions.Result;
import dev.mars.jtable.host.Configuration;
import dev.mars.jtable.host.Configuration.Scope;
import dev.mars.jtable.host.Runs;
import dev.mars.jtable.host.Runs.Run;
import io.quarkus.security.Authenticated;
import jakarta.enterprise.context.RequestScoped;
import jakarta.enterprise.inject.Instance;
import jakarta.inject.Inject;
import jakarta.ws.rs.*;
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
    @PathParam("org") UUID org;
    @PathParam("ns") UUID ns;

    public record PreviewInput(String subject, long revision, String sample) {}
    public record ExecutionInput(UUID submissionKey, UUID pipelineId, int version) {}

    private Scope scope() { return new Scope(org, ns, null); }

    @POST @Path("workspaces/{ws}/previews")
    @Operation(operationId = "previewCsv")
    @APIResponse(responseCode = "200", description = "Bounded CSV preview and prepared download",
            content = @Content(schema = @Schema(implementation = Runs.Preview.class)))
    public Response preview(@PathParam("ws") UUID workspace, PreviewInput body) {
        if (body == null) return Problem.response(400, "missing-body", "A request body is required");
        return Responses.send(caller.get().runs().preview(new Scope(org, ns, workspace),
                body.subject(), body.revision(), body.sample()));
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
    public record StagePreview(String subject, long revision, String sample, String target, UUID id) {}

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
        return previews.cancel(new RunningPreviews.Key(new Scope(org, ns, workspace), caller.get().actor().id(), id)) ? Response.noContent().build()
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
        var draft = service.designs().draft(scope,body.subject());
        if (!draft.isOk()) return Responses.send(draft);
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
                var task = new java.util.concurrent.FutureTask<>(() -> service.runs().preview(scope,body.subject(),
                        body.revision(),body.sample(),body.target(),progress));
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
    @Operation(operationId = "submitExecution")
    @APIResponse(responseCode = "202", description = "Durable execution or its original submission",
            content = @Content(schema = @Schema(implementation = Run.class)))
    public Response submit(ExecutionInput body) {
        if (body == null) return Problem.response(400, "missing-body", "A request body is required");
        var result = caller.get().runs().submit(scope(), body.submissionKey(), body.pipelineId(), body.version());
        if (!result.isOk()) return Responses.send(result);
        var run = result.orElseThrow();
        var location = URI.create("/api/v1/orgs/" + org + "/namespaces/" + ns + "/runs/" + run.id());
        return Response.accepted(run).location(location).build();
    }

    @GET @Path("runs")
    @Operation(operationId = "runHistory")
    @APIResponse(responseCode = "200", description = "Namespace history, newest first",
            content = @Content(schema = @Schema(implementation = Run[].class)))
    public Response history(@QueryParam("limit") @DefaultValue("25") int limit, @QueryParam("before") UUID before) {
        return Responses.send(caller.get().runs().history(scope(), limit, before));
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
