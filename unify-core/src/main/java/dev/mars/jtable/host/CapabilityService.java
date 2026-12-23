package dev.mars.jtable.host;

import dev.mars.jtable.definitions.Result;
import dev.mars.jtable.host.AccessPolicy.Action;
import dev.mars.jtable.host.AccessPolicy.ResourceRef;

import java.util.List;

public record CapabilityService(AccessPolicy policy) {
    public record Capabilities(String displayName, List<String> actions) {}

    public Result<Capabilities> discover(HostContext context) {
        return context.requireNamespace().then(ns -> policy.guard(context, Action.DISCOVER,
                new ResourceRef(ResourceRef.Type.NAMESPACE, context.organisation(), ns, null),
                () -> Result.ok(new Capabilities(context.principal().displayName(), java.util.Arrays.stream(Action.values())
                        .filter(action -> policy.decide(context.principal(), action,
                                new ResourceRef(ResourceRef.Type.NAMESPACE, context.organisation(), ns, null)).allowed())
                        .map(Enum::name).toList()))));
    }
}
