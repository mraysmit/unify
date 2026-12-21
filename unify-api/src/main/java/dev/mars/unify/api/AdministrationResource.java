package dev.mars.unify.api;

import dev.mars.jtable.host.Configuration;
import dev.mars.jtable.host.Configuration.*;
import io.quarkus.security.Authenticated;
import jakarta.enterprise.inject.Instance;
import jakarta.inject.Inject;
import jakarta.ws.rs.*;
import jakarta.ws.rs.core.Response;
import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.media.Content;
import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.eclipse.microprofile.openapi.annotations.responses.APIResponse;
import org.eclipse.microprofile.openapi.annotations.security.SecurityRequirement;

import java.util.UUID;

@Authenticated
@SecurityRequirement(name = "bearer")
@Produces("application/json")
@Consumes("application/json")
@APIResponse(responseCode = "default", description = "Authentication, scope, validation, conflict or service error",
        content = @Content(mediaType = Problem.MEDIA, schema = @Schema(implementation = Problem.class)))
@Path("/api/v1")
public class AdministrationResource {
    @Inject Instance<Configuration> caller;
    public record StructureInput(Kind kind, String name, String description, String adminGroup) {}
    public record GrantInput(String group, Role role) {}

    @GET @Path("contexts")
    @Operation(operationId = "contexts")
    @APIResponse(responseCode = "200", description = "contexts",
            content = @Content(schema = @Schema(implementation = Context[].class)))
    public Response contexts() {
        return Responses.send(caller.get().contexts());
    }

    @POST @Path("orgs/{org}/structure")
    @Operation(operationId = "createStructure")
    @APIResponse(responseCode = "200", description = "createStructure",
            content = @Content(schema = @Schema(implementation = Structure.class)))
    public Response createStructure(@PathParam("org") UUID org,
            StructureInput body) {
        if (body == null) return Problem.response(400, "missing-body", "A request body is required");
        return Responses.send(caller.get().administration().create(org, body.kind(), body.name(), body.description(), body.adminGroup()));
    }

    @PUT @Path("orgs/{org}/structure/{kind}/{id}")
    @Operation(operationId = "renameStructure")
    @APIResponse(responseCode = "200", description = "renameStructure",
            content = @Content(schema = @Schema(implementation = Structure.class)))
    public Response renameStructure(@PathParam("org") UUID org,
            @PathParam("kind") Kind kind,
            @PathParam("id") UUID id,
            StructureInput body,
            @HeaderParam("If-Match") String etag) {
        if (body == null) return Problem.response(400, "missing-body", "A request body is required");
        return Responses.conditional(etag, revision ->
                caller.get().administration().change(org, kind, id, revision, body.name(), body.description(), false));
    }

    @DELETE @Path("orgs/{org}/structure/{kind}/{id}")
    @Operation(operationId = "removeStructure")
    @APIResponse(responseCode = "200", description = "removeStructure",
            content = @Content(schema = @Schema(implementation = Structure.class)))
    public Response removeStructure(@PathParam("org") UUID org,
            @PathParam("kind") Kind kind,
            @PathParam("id") UUID id,
            @HeaderParam("If-Match") String etag) {
        return Responses.conditional(etag, revision ->
                caller.get().administration().change(org, kind, id, revision, null, null, true));
    }

    @GET @Path("orgs/{org}/grants")
    @Operation(operationId = "listGrants")
    @APIResponse(responseCode = "200", description = "listGrants",
            content = @Content(schema = @Schema(implementation = Grant[].class)))
    public Response listGrants(@PathParam("org") UUID org,
            @QueryParam("namespace") UUID ns) {
        return Responses.send(caller.get().administration().grants(new Scope(org, ns, null)));
    }

    @POST @Path("orgs/{org}/grants")
    @Operation(operationId = "addGrant")
    @APIResponse(responseCode = "200", description = "addGrant",
            content = @Content(schema = @Schema(implementation = Grant.class)))
    public Response addGrant(@PathParam("org") UUID org,
            @QueryParam("namespace") UUID ns,
            GrantInput body) {
        if (body == null) return Problem.response(400, "missing-body", "A request body is required");
        return Responses.send(caller.get().administration().grant(new Scope(org, ns, null), body.group(), body.role()));
    }

    @DELETE @Path("orgs/{org}/grants/{id}")
    @Operation(operationId = "revokeGrant")
    @APIResponse(responseCode = "200", description = "revokeGrant",
            content = @Content(schema = @Schema(implementation = Grant.class)))
    public Response revokeGrant(@PathParam("org") UUID org,
            @QueryParam("namespace") UUID ns,
            @PathParam("id") UUID id) {
        return Responses.send(caller.get().administration().revoke(new Scope(org, ns, null), id));
    }
}
