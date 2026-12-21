package dev.mars.unify.api;

import dev.mars.jtable.definitions.NamespaceId;
import dev.mars.jtable.definitions.OrganisationId;
import dev.mars.jtable.definitions.Result;
import dev.mars.jtable.host.Configuration;
import dev.mars.jtable.host.HostContext;
import io.quarkus.security.Authenticated;
import jakarta.inject.Inject;
import jakarta.ws.rs.*;
import jakarta.ws.rs.core.Response;
import org.eclipse.microprofile.openapi.annotations.Operation;
import org.eclipse.microprofile.openapi.annotations.media.Content;
import org.eclipse.microprofile.openapi.annotations.media.Schema;
import org.eclipse.microprofile.openapi.annotations.responses.APIResponse;
import org.eclipse.microprofile.openapi.annotations.security.SecurityRequirement;
import org.eclipse.microprofile.openapi.annotations.security.SecurityScheme;
import org.eclipse.microprofile.openapi.annotations.enums.SecuritySchemeType;

import java.util.List;

@Path("/api/v1/orgs/{org}/namespaces/{ns}/capabilities")
@SecurityScheme(securitySchemeName = "bearer", type = SecuritySchemeType.HTTP, scheme = "bearer", bearerFormat = "JWT")
public class CapabilityResource {
    public record Capabilities(@Schema(required = true) String displayName,
                               @Schema(required = true) List<String> actions) {}

    @Inject jakarta.enterprise.inject.Instance<Configuration> current;

    @GET
    @Authenticated
    @SecurityRequirement(name = "bearer")
    @Operation(operationId = "discover")
    @Produces("application/json")
    @APIResponse(responseCode = "200", description = "Available actions",
            content = @Content(schema = @Schema(implementation = Capabilities.class)))
    @APIResponse(responseCode = "400", description = "Invalid scope",
            content = @Content(mediaType = Problem.MEDIA, schema = @Schema(implementation = Problem.class)))
    @APIResponse(responseCode = "401", description = "Bearer token required",
            content = @Content(mediaType = Problem.MEDIA, schema = @Schema(implementation = Problem.class)))
    @APIResponse(responseCode = "403", description = "Access denied",
            content = @Content(mediaType = Problem.MEDIA, schema = @Schema(implementation = Problem.class)))
    public Response discover(@PathParam("org") String org, @PathParam("ns") String ns) {
        var caller = current.get();
        HostContext context;
        try {
            context = new HostContext(OrganisationId.parse(org), NamespaceId.parse(ns), null, caller.actor().principal());
            if (!context.organisation().toString().equalsIgnoreCase(org)
                    || !context.namespace().toString().equalsIgnoreCase(ns)) {
                return Problem.invalidScope();
            }
        } catch (IllegalArgumentException e) {
            return Problem.invalidScope();
        }
        return switch (caller.capabilities(new Configuration.Scope(context.organisation().value(), context.namespace().value(), null))) {
            case Result.Ok(var value) -> Response.ok(new Capabilities(value.displayName(), value.actions())).build();
            case Result.Denied<?> ignored -> Problem.response(403, "access-denied", "Access denied");
            case Result.Invalid<?> ignored -> Problem.invalidScope();
            default -> Problem.response(503, "unavailable", "Service unavailable");
        };
    }
}
