package dev.mars.unify.api;

import dev.mars.jtable.host.Configuration;
import dev.mars.jtable.host.Plans;
import dev.mars.jtable.host.RunParameter;
import dev.mars.jtable.host.Bundles;
import dev.mars.jtable.host.Configuration.*;
import io.quarkus.security.Authenticated;
import jakarta.enterprise.inject.Instance;
import jakarta.inject.Inject;
import jakarta.ws.rs.*;
import jakarta.ws.rs.core.Response;
import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.media.Content;
import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.eclipse.microprofile.openapi.annotations.parameters.Parameter;
import org.eclipse.microprofile.openapi.annotations.responses.APIResponse;
import org.eclipse.microprofile.openapi.annotations.security.SecurityRequirement;

import java.util.UUID;

@jakarta.enterprise.context.RequestScoped
@Authenticated
@SecurityRequirement(name = "bearer")
@Produces("application/json")
@Consumes("application/json")
@APIResponse(responseCode = "default", description = "Authentication, scope, validation, conflict or service error",
        content = @Content(mediaType = Problem.MEDIA, schema = @Schema(implementation = Problem.class)))
@Path("/api/v1/orgs/{org}/namespaces/{ns}")
public class DesignResource {
    @Inject Instance<Configuration> caller;
    @PathParam("org") UUID org;
    @PathParam("ns") UUID ns;

    public record DraftInput(int baseVersion, Design design, String sample) {}
    public record SaveInput(String sample, String note,
            @Schema(description = "Runtime values for validation only. Required for sensitive declarations.")
            java.util.List<RunParameter> parameters) {}
    public record ProviderInput(String kind, String name, String description, String category, String connector) {}
    public record PreferencesInput(String layout) {}

    private Scope scope(UUID ws) { return new Scope(org, ns, ws); }

    @GET @Path("catalogue")
    @Operation(operationId = "catalogue")
    @APIResponse(responseCode = "200", description = "catalogue",
            content = @Content(schema = @Schema(implementation = Page.class)))
    public Response catalogue(@QueryParam("q") @DefaultValue("") String text,
            @Parameter(
                    description = "CSV, JSON, XML, HTTP_JSON, H2, SQLITE, ORACLE, SQLSERVER or JDBC for all four database connectors")
            @QueryParam("connector") @DefaultValue("") String connector,
            @QueryParam("kind") @DefaultValue("") String kind,
            @QueryParam("category") @DefaultValue("") String category,
            @QueryParam("cursor") String cursor,
            @QueryParam("limit") @DefaultValue("50") int limit) {
        return Responses.send(caller.get().designs().list(scope(null), true, text, kind, category, connector, cursor, limit));
    }

    @GET @Path("definitions")
    @Operation(operationId = "definitions")
    @APIResponse(responseCode = "200", description = "definitions",
            content = @Content(schema = @Schema(implementation = Page.class)))
    public Response definitions(@QueryParam("q") @DefaultValue("") String text,
            @QueryParam("kind") @DefaultValue("") String kind,
            @QueryParam("category") @DefaultValue("") String category,
            @QueryParam("cursor") String cursor,
            @QueryParam("limit") @DefaultValue("50") int limit) {
        return Responses.send(caller.get().designs().list(scope(null), false, text, kind, category, cursor, limit));
    }

    @GET @Path("definitions/{id}/versions/{version}")
    @Operation(operationId = "loadVersion")
    @APIResponse(responseCode = "200", description = "loadVersion",
            content = @Content(schema = @Schema(implementation = Version.class)))
    public Response loadVersion(@PathParam("id") UUID id,
            @PathParam("version") int version) {
        return Responses.send(caller.get().designs().load(scope(null), id, version));
    }

    public record ViewInput(String name, UUID pipelineId, int version, String stage, int baseVersion) {}

    @POST @Path("plans/check")
    @Operation(operationId = "checkPlan")
    @APIResponse(responseCode = "200", description = "Output contract and origins, without reading input",
            content = @Content(schema = @Schema(implementation = Plans.Inspection.class)))
    public Response check(Plans.Input body) {
        return Responses.send(caller.get().plans().check(scope(null), body == null ? null : body.recipe()));
    }

    @POST @Path("plans/outline")
    @Operation(operationId = "outlineStage")
    @APIResponse(responseCode = "200", description = "Fields available to one stage and its editable form, when it has one",
            content = @Content(schema = @Schema(implementation = Plans.Outline.class)))
    public Response outline(Plans.Location body) {
        return Responses.send(caller.get().plans().outline(scope(null), body));
    }

    @POST @Path("plans/compose")
    @Operation(operationId = "composeStage")
    @APIResponse(responseCode = "200", description = "The statement for a form. No changes are applied.",
            content = @Content(schema = @Schema(implementation = Plans.Composed.class)))
    public Response compose(Plans.Composition body) {
        return Responses.send(caller.get().plans().compose(scope(null), body));
    }

    @GET @Path("definitions/{id}/versions")
    @Operation(operationId = "listVersions")
    @APIResponse(responseCode = "200", description = "Up to 25 saved versions, newest first",
            content = @Content(schema = @Schema(implementation = dev.mars.jtable.host.Designs.Revision[].class)))
    public Response versions(@PathParam("id") UUID id, @QueryParam("before") @DefaultValue("2147483647") int before) {
        return Responses.send(caller.get().designs().revisions(scope(null),id,before));
    }

    @POST @Path("plans/bind-view")
    @Operation(operationId = "bindView")
    @APIResponse(responseCode = "200", description = "Validated recipe pinned to the requested view version",
            content = @Content(schema = @Schema(implementation = dev.mars.jtable.pipeline.execution.Recipe.class)))
    public Response bindView(Plans.BindViewInput body) {
        return Responses.send(caller.get().plans().bindView(scope(null), body));
    }

    @POST @Path("plans/rename-result")
    @Operation(operationId = "renameResult")
    @APIResponse(responseCode = "200", description = "Validated proposal including downstream SQL",
            content = @Content(schema = @Schema(implementation = dev.mars.jtable.pipeline.execution.Recipe.class)))
    public Response renameResult(Plans.ResultRename body) {
        return Responses.send(caller.get().plans().renameResult(scope(null),body));
    }

    @POST @Path("plans/rename")
    @Operation(operationId = "proposeRename")
    @APIResponse(responseCode = "200", description = "Proposed SQL changes. No changes are applied.",
            content = @Content(schema = @Schema(implementation = Plans.Rewrite.class)))
    public Response rename(Plans.RenameInput body) {
        if (body == null) return Problem.response(400, "missing-body", "A request body is required");
        return Responses.send(caller.get().plans().rename(scope(null), body.recipe(), body.stage(), body.before(), body.after()));
    }

    @POST @Path("views")
    @Operation(operationId = "publishView")
    @APIResponse(responseCode = "200", description = "Published query, contract and immutable pipeline dependency",
            content = @Content(schema = @Schema(implementation = Plans.Published.class)))
    public Response publish(ViewInput body) {
        if (body == null) return Problem.response(400, "missing-body", "A request body is required");
        return Responses.send(caller.get().plans().publish(scope(null), body.name(), body.pipelineId(), body.version(),
                body.stage(), body.baseVersion()));
    }

    @GET @Path("definitions/{id}/versions/{version}/bundle")
    @Operation(operationId = "exportBundle")
    @APIResponse(responseCode = "200", description = "Versioned definition and exact dependency graph",
            content = @Content(schema = @Schema(implementation = Bundles.Bundle.class)))
    public Response exportBundle(@PathParam("id") UUID id, @PathParam("version") int version) {
        return Responses.send(caller.get().bundles().export(scope(null),id,version));
    }

    @POST @Path("bundles/inspect")
    @Operation(operationId = "inspectBundle")
    @APIResponse(responseCode = "200", description = "Read-only graph validation and name conflicts",
            content = @Content(schema = @Schema(implementation = Bundles.Report.class)))
    public Response inspectBundle(Bundles.Request body) {
        return Responses.send(caller.get().bundles().inspect(scope(null),body));
    }

    @POST @Path("bundles/import")
    @Operation(operationId = "importBundle")
    @APIResponse(responseCode = "200", description = "Atomic restore with remapped IDs",
            content = @Content(schema = @Schema(implementation = Bundles.Report.class)))
    public Response importBundle(Bundles.Request body) {
        return Responses.send(caller.get().bundles().restore(scope(null),body));
    }

    @POST @Path("providers/{id}/versions/{version}/connection")
    @Operation(operationId = "checkConnection")
    @APIResponse(responseCode = "200", description = "Validate a reader or explicitly test its server connection",
            content = @Content(schema = @Schema(implementation = Probe.class)))
    public Response connection(@PathParam("id") UUID id, @PathParam("version") int version,
                               @QueryParam("live") boolean live, @QueryParam("get") boolean get) {
        return Responses.send(caller.get().connection(scope(null),id,version,live,get));
    }

    @POST @Path("providers")
    @Operation(operationId = "registerProvider")
    @APIResponse(responseCode = "200", description = "registerProvider",
            content = @Content(schema = @Schema(implementation = Version.class)))
    public Response registerProvider(ProviderInput body) {
        if (body == null) return Problem.response(400, "missing-body", "A request body is required");
        return Responses.send(caller.get().designs().provider(scope(null), null, 0, body.kind(), body.name(),
                body.description(), body.category(), body.connector()));
    }

    @PUT @Path("providers/{id}")
    @Operation(operationId = "reviseProvider")
    @APIResponse(responseCode = "200", description = "reviseProvider",
            content = @Content(schema = @Schema(implementation = Version.class)))
    public Response reviseProvider(@PathParam("id") UUID id,
            ProviderInput body,
            @HeaderParam("If-Match") String etag) {
        if (body == null) return Problem.response(400, "missing-body", "A request body is required");
        return Responses.conditional(etag, revision ->
                caller.get().designs().provider(scope(null), id, revision, body.kind(), body.name(),
                        body.description(), body.category(), body.connector()));
    }

    @GET @Path("workspaces/{ws}/drafts")
    @Operation(operationId = "listDrafts")
    @APIResponse(responseCode = "200", description = "listDrafts",
            content = @Content(schema = @Schema(implementation = Draft[].class)))
    public Response listDrafts(@PathParam("ws") UUID ws) {
        return Responses.send(caller.get().designs().drafts(scope(ws)));
    }

    @GET @Path("workspaces/{ws}/drafts/{subject}")
    @Operation(operationId = "readDraft")
    @APIResponse(responseCode = "200", description = "readDraft",
            content = @Content(schema = @Schema(implementation = Draft.class)))
    public Response readDraft(@PathParam("ws") UUID ws,
            @PathParam("subject") String subject) {
        return Responses.send(caller.get().designs().draft(scope(ws), subject));
    }

    @PUT @Path("workspaces/{ws}/drafts/{subject}")
    @Operation(operationId = "applyDraft")
    @APIResponse(responseCode = "200", description = "applyDraft",
            content = @Content(schema = @Schema(implementation = Draft.class)))
    public Response applyDraft(@PathParam("ws") UUID ws,
            @PathParam("subject") String subject,
            DraftInput body,
            @HeaderParam("If-Match") String etag) {
        if (body == null) return Problem.response(400, "missing-body", "A request body is required");
        return Responses.conditional(etag, revision ->
                caller.get().designs().apply(scope(ws), subject, revision, body.baseVersion(), body.design(), body.sample()));
    }

    @DELETE @Path("workspaces/{ws}/drafts/{subject}")
    @Operation(operationId = "discardDraft")
    @APIResponse(responseCode = "200", description = "discardDraft",
            content = @Content(schema = @Schema(implementation = Draft.class)))
    public Response discardDraft(@PathParam("ws") UUID ws,
            @PathParam("subject") String subject,
            @HeaderParam("If-Match") String etag) {
        return Responses.conditional(etag, revision ->
                caller.get().designs().discard(scope(ws), subject, revision));
    }

    @POST @Path("workspaces/{ws}/drafts/{subject}/versions")
    @Operation(operationId = "saveDraft")
    @APIResponse(responseCode = "200", description = "saveDraft",
            content = @Content(schema = @Schema(implementation = Draft.class)))
    public Response saveDraft(@PathParam("ws") UUID ws,
            @PathParam("subject") String subject,
            SaveInput body, @HeaderParam("If-Match") String etag) {
        return Responses.conditional(etag, revision ->
                caller.get().designs().save(scope(ws), subject, revision, body == null ? null : body.sample(),
                        body == null ? null : body.note(), body == null ? null : body.parameters()));
    }

    @PUT @Path("workspaces/{ws}/preferences")
    @Operation(operationId = "setPreferences")
    @APIResponse(responseCode = "200", description = "setPreferences",
            content = @Content(schema = @Schema(implementation = Preference.class)))
    public Response setPreferences(@PathParam("ws") UUID ws,
            PreferencesInput body,
            @HeaderParam("If-Match") String etag) {
        if (body == null) return Problem.response(400, "missing-body", "A request body is required");
        return Responses.conditional(etag, revision ->
                caller.get().prefer(scope(ws), body.layout(), revision));
    }
}
