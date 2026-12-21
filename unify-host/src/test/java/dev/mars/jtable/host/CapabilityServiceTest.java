package dev.mars.jtable.host;

import dev.mars.jtable.definitions.NamespaceId;
import dev.mars.jtable.definitions.OrganisationId;
import dev.mars.jtable.definitions.Result;
import org.junit.jupiter.api.Test;

import static org.junit.jupiter.api.Assertions.*;

class CapabilityServiceTest {
    private final OrganisationId org = OrganisationId.random();
    private final NamespaceId ns = NamespaceId.random();
    private final HostContext.Principal user = new HostContext.Principal("u1", "Alex");
    private final HostContext context = new HostContext(org, ns, null, user);

    @Test void onlyConfiguredScopeAndPrincipalCanDiscover() {
        var policy = new ScopedAccessPolicy(org, ns, user, true);
        var service = new CapabilityService(policy);
        var capabilities = service.discover(context).orElseThrow();
        assertEquals("Alex", capabilities.displayName());
        assertEquals(java.util.List.of("DISCOVER"), capabilities.actions());
        assertInstanceOf(Result.Denied.class, service.discover(new HostContext(org, NamespaceId.random(), null, user)));
        assertInstanceOf(Result.Denied.class, service.discover(new HostContext(OrganisationId.random(), ns, null, user)));
        assertInstanceOf(Result.Denied.class, service.discover(new HostContext(org, ns, null,
                new HostContext.Principal("u2", "Alex"))));
        assertInstanceOf(Result.Invalid.class, service.discover(new HostContext(org, null, null, user)));
    }

    @Test void authenticatedCallerWithoutGrantIsDenied() {
        var service = new CapabilityService(new ScopedAccessPolicy(org, ns, user, false));
        assertInstanceOf(Result.Denied.class, service.discover(context));
    }
}
