package dev.mars.unify.api;

import dev.mars.jtable.host.Configuration;
import dev.mars.jtable.host.Configuration.*;
import dev.mars.jtable.host.Connections.ConnectionSettings;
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

@jakarta.enterprise.context.RequestScoped
@Authenticated
@SecurityRequirement(name = "bearer")
@Produces("application/json")
@Consumes("application/json")
@APIResponse(responseCode = "default", description = "Authentication, scope, validation, conflict or service error",
        content = @Content(mediaType = Problem.MEDIA, schema = @Schema(implementation = Problem.class)))
@Path("/api/v1/orgs/{org}/namespaces/{ns}/connections")
public class ConnectionResource {
    @Inject Instance<Configuration> caller;
    @PathParam("org") UUID org;
    @PathParam("ns") UUID ns;

    private Scope scope() { return new Scope(org, ns, null); }

    @POST
    @Operation(operationId = "createConnection")
    @APIResponse(responseCode = "200", description = "First version of a connection",
            content = @Content(schema = @Schema(implementation = Version.class)))
    public Response create(ConnectionSettings body) {
        return Responses.send(caller.get().connections().save(scope(), null, 0, body));
    }

    @PUT @Path("{id}")
    @Operation(operationId = "reviseConnection")
    @APIResponse(responseCode = "200", description = "Next version. Pipelines keep the version they pin",
            content = @Content(schema = @Schema(implementation = Version.class)))
    public Response revise(@PathParam("id") UUID id, ConnectionSettings body, @HeaderParam("If-Match") String etag) {
        return Responses.conditional(etag, version -> caller.get().connections().save(scope(), id, version, body));
    }

    @POST @Path("check")
    @Operation(operationId = "checkConnectionSettings")
    @APIResponse(responseCode = "200", description = "Validate unsaved settings or explicitly test their endpoint",
            content = @Content(schema = @Schema(implementation = Probe.class)))
    public Response check(ConnectionSettings body, @QueryParam("live") boolean live, @QueryParam("get") boolean get) {
        return Responses.send(caller.get().connections().check(scope(), body, live, get));
    }
}
