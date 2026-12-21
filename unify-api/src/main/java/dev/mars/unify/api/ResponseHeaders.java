package dev.mars.unify.api;

import jakarta.ws.rs.container.ContainerRequestContext;
import jakarta.ws.rs.container.ContainerResponseContext;
import jakarta.ws.rs.container.ContainerResponseFilter;
import jakarta.ws.rs.ext.Provider;

import java.util.UUID;

@Provider
public class ResponseHeaders implements ContainerResponseFilter {
    @Override
    public void filter(ContainerRequestContext request, ContainerResponseContext response) {
        var headers = response.getHeaders();
        headers.putSingle("X-API-Version", "1");
        headers.putSingle("Cache-Control", "no-store");
        if (!headers.containsKey("X-Correlation-ID")) {
            headers.putSingle("X-Correlation-ID", UUID.randomUUID().toString());
        }
    }
}
