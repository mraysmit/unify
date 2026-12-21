package dev.mars.jtable.host;

import dev.mars.jtable.host.AccessPolicy.Action;
import dev.mars.jtable.host.Configuration.Role;
import org.junit.jupiter.api.Test;
import java.util.*;

import static dev.mars.jtable.host.AccessPolicy.Action.*;
import static dev.mars.jtable.host.Configuration.Role.*;
import static org.junit.jupiter.api.Assertions.*;

class GrantPolicyTest {
    @Test void permissionsAreAdditiveAndClosedByDefault() {
        var viewer = EnumSet.of(DISCOVER, INSPECT, VIEW_HISTORY);
        var editor = EnumSet.copyOf(viewer);
        editor.addAll(Set.of(SAVE, BIND, TEST_CONNECTION, USE_CONNECTION));
        var publisher = EnumSet.copyOf(editor);
        publisher.add(PUBLISH);
        var operator = EnumSet.copyOf(viewer);
        operator.addAll(Set.of(EXECUTE, USE_CONNECTION));
        check(Set.of(), Set.of());
        check(Set.of(VIEWER), viewer);
        check(Set.of(EDITOR), editor);
        check(Set.of(PUBLISHER), publisher);
        check(Set.of(OPERATOR), operator);
        check(Set.of(ADMINISTRATOR), EnumSet.allOf(Action.class));
        editor.addAll(operator);
        check(Set.of(EDITOR, OPERATOR), editor);
    }

    private void check(Set<Role> roles, Set<Action> expected) {
        var user = new HostContext.Principal("u1", "Alex");
        var policy = new GrantPolicy(user, UUID.randomUUID(), UUID.randomUUID(), roles);
        for (var action : Action.values()) assertEquals(expected.contains(action), policy.permits(action), action.name());
    }
}
