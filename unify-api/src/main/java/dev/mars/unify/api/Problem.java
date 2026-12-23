package dev.mars.unify.api;

import com.fasterxml.jackson.annotation.JsonInclude;
import dev.mars.jtable.definitions.Result;
import io.quarkus.security.AuthenticationFailedException;
import io.quarkus.security.UnauthorizedException;
import jakarta.ws.rs.core.Response;
import org.jboss.resteasy.reactive.server.ServerExceptionMapper;

import java.util.List;
import java.util.UUID;

/** {@code issues} locates each validation failure and is absent for other problems. */
public record Problem(int status, String code, String title, String correlationId,
                      @JsonInclude(JsonInclude.Include.NON_NULL) List<Result.Issue> issues) {
    static final String MEDIA = "application/problem+json";

    static Response invalidScope() {
        return response(400, "invalid-scope", "Expected organisation and namespace UUIDs");
    }

    static Response response(int status, String code, String title) { return response(status, code, title, null); }

    static Response response(int status, String code, String title, List<Result.Issue> issues) {
        var problem = new Problem(status, code, title, UUID.randomUUID().toString(), issues);
        return Response.status(status).type(MEDIA).header("X-Correlation-ID", problem.correlationId())
                .entity(problem).build();
    }

    public static class ErrorMapping {
        @ServerExceptionMapper({jakarta.ws.rs.BadRequestException.class,
                tools.jackson.databind.exc.UnrecognizedPropertyException.class,
                tools.jackson.core.JacksonException.class})
        public Response malformed() {
            return response(400, "invalid-request", "Invalid request body");
        }

        @ServerExceptionMapper({AuthenticationFailedException.class, UnauthorizedException.class})
        public Response unauthorized() {
            return Response.fromResponse(response(401, "unauthenticated", "Sign in required"))
                    .header("WWW-Authenticate", "Bearer").build();
        }
    }
}
