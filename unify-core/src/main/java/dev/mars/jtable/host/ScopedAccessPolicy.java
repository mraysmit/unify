package dev.mars.jtable.host;

import dev.mars.jtable.definitions.NamespaceId;
import dev.mars.jtable.definitions.OrganisationId;
import dev.mars.jtable.host.HostContext.Principal;

/** Single-scope discovery grant until durable grants are available. Grants no catalogue entries. */
public record ScopedAccessPolicy(OrganisationId organisation, NamespaceId namespace,
                                 Principal subject, boolean discover) implements AccessPolicy {
    @Override
    public Decision decide(Principal principal, Action action, ResourceRef resource) {
        return discover && action == Action.DISCOVER && resource.type() == ResourceRef.Type.NAMESPACE
                && resource.organisation().equals(organisation) && resource.namespace().equals(namespace)
                && principal.equals(subject) ? Decision.ALLOW : Decision.deny("No matching grant");
    }

    @Override
    public CatalogueVisibility visibility(Principal principal, NamespaceRef namespace) {
        return CatalogueVisibility.NONE;
    }
}
