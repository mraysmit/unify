package dev.mars.jtable.host;

import dev.mars.jtable.definitions.*;
import dev.mars.jtable.host.Configuration.Role;
import dev.mars.jtable.host.HostContext.Principal;

import java.util.*;

/** A snapshot for one transaction, never cached between requests. */
public record GrantPolicy(Principal subject, UUID organisation, UUID namespace, Set<Role> roles)
        implements AccessPolicy {
    public GrantPolicy {
        roles = Set.copyOf(roles);
    }

    public boolean permits(Action action) {
        if (roles.isEmpty()) return false;
        if (roles.contains(Role.ADMINISTRATOR)) return true;
        boolean editor = roles.contains(Role.EDITOR) || roles.contains(Role.PUBLISHER);
        return switch (action) {
            case DISCOVER, INSPECT, VIEW_HISTORY -> true;
            case BIND, SAVE, TEST_CONNECTION -> editor;
            case PUBLISH -> roles.contains(Role.PUBLISHER);
            case USE_CONNECTION -> editor || roles.contains(Role.OPERATOR);
            case EXECUTE -> roles.contains(Role.OPERATOR);
            case ADMINISTER_STRUCTURE -> false;
        };
    }

    @Override public Decision decide(Principal principal, Action action, ResourceRef ref) {
        UUID ns = ref.namespace() == null ? null : ref.namespace().value();
        return subject.equals(principal) && organisation.equals(ref.organisation().value())
                && Objects.equals(namespace, ns) && permits(action)
                ? Decision.ALLOW : Decision.deny("No matching grant");
    }

    @Override public CatalogueVisibility visibility(Principal principal, NamespaceRef ref) {
        return subject.equals(principal) && organisation.equals(ref.organisation().value())
                && ref.namespace().value().equals(namespace) && permits(Action.DISCOVER)
                ? CatalogueVisibility.ALL : CatalogueVisibility.NONE;
    }
}
