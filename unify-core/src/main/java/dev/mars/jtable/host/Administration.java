package dev.mars.jtable.host;

import dev.mars.jtable.definitions.Result;
import dev.mars.jtable.host.ConfigurationStore.Session;

import java.util.*;

import static dev.mars.jtable.host.AccessPolicy.Action.ADMINISTER_STRUCTURE;
import static dev.mars.jtable.host.Configuration.*;
import static dev.mars.jtable.host.ConfigurationStore.Lock.*;

public record Administration(Configuration service) {
    public Result<List<Grant>> grants(Scope scope) {
        return service.check(scope, ADMINISTER_STRUCTURE, READ, (tx, policy) -> Result.ok(tx.grants(scope.org(), scope.ns())));
    }

    public Result<Grant> grant(Scope scope, String group, Role role) {
        return service.check(scope, ADMINISTER_STRUCTURE, ADMIN, (tx, policy) -> {
            if (!validName(group) || role == null) return invalid("grant");
            return Result.ok(tx.grant(scope.org(), scope.ns(), group, role));
        });
    }

    public Result<Grant> revoke(Scope scope, UUID id) {
        return service.check(scope, ADMINISTER_STRUCTURE, ADMIN, (tx, policy) -> {
            var grants = tx.grants(scope.org(), scope.ns());
            var grant = grants.stream().filter(g -> g.id().equals(id)).findFirst().orElse(null);
            if (grant == null) return missing();
            if (grant.ns() == null && grant.role() == Role.ADMINISTRATOR
                    && grants.stream().filter(g -> g.role() == Role.ADMINISTRATOR).count() == 1) {
                return Result.conflict("last-administrator", null);
            }
            tx.revoke(id);
            return Result.ok(grant);
        });
    }

    public Result<Structure> create(UUID org, Kind kind, String name, String description, String adminGroup) {
        return service.check(new Scope(org, null, null), ADMINISTER_STRUCTURE, ADMIN, (tx, policy) -> {
            if (kind == null || !validName(name) || !validDescription(description)) return invalid("structure");
            var id = UUID.randomUUID();
            if (kind == Kind.ORGANISATION) {
                if (!validName(adminGroup)) return invalid("adminGroup");
                return Result.ok(install(tx, id, name, description, UUID.randomUUID(), adminGroup));
            }
            return Result.ok(tx.createStructure(org, kind, id, name, description));
        });
    }

    public static Structure install(Session tx, UUID org, String name, String description, UUID ns, String adminGroup) {
        if (!validName(adminGroup)) throw new IllegalArgumentException("Invalid initial group");
        var result = tx.createStructure(org, Kind.ORGANISATION, org, name, description);
        tx.createStructure(org, Kind.NAMESPACE, ns, "default", "");
        tx.createStructure(org, Kind.WORKSPACE, UUID.randomUUID(), "Design", "");
        tx.grant(org, null, adminGroup, Role.ADMINISTRATOR);
        return result;
    }

    public Result<Structure> change(UUID org, Kind kind, UUID id, long expected,
                                    String name, String description, boolean delete) {
        var scope = new Scope(org, kind == Kind.NAMESPACE ? id : null, null);
        return service.check(scope, ADMINISTER_STRUCTURE, ADMIN, (tx, policy) -> {
            var current = tx.structure(org, kind, id);
            if (current == null) return missing();
            if (current.revision() != expected) return stale(current.revision());
            if (kind == Kind.NAMESPACE && current.name().equals("default")
                    && (delete || !current.name().equals(name))) return Result.conflict("protected-default", null);
            if (!delete) {
                if (!validName(name) || !validDescription(description)) return invalid("structure");
                return Result.ok(tx.rename(current, name, description));
            }
            if (!tx.removable(current)) return Result.conflict("structure-in-use", null);
            tx.remove(current);
            return Result.ok(current);
        });
    }
}
