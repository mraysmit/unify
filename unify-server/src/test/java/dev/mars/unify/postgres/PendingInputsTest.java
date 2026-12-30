package dev.mars.unify.postgres;

import dev.mars.jtable.host.RunParameter;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class PendingInputsTest {
    private final PendingInputs pending = new PendingInputs();
    private final UUID run = UUID.randomUUID();
    private final List<RunParameter> values = List.of(new RunParameter("Filter","name","private-canary"));

    @Test void onlyTheOwnerCanSupplyInputsUntilDiscard() {
        assertTrue(pending.reserve(run, values));
        assertFalse(pending.reserve(run, List.of()));
        assertTrue(pending.committedIds().isEmpty());
        pending.committed(run);
        assertEquals(Set.of(run), pending.committedIds());
        assertNull(new PendingInputs().forClaim(run));
        assertEquals(values,pending.forClaim(run));
        assertEquals(Set.of(run), pending.committedIds());
        pending.discard(run);
        assertNull(pending.forClaim(run));
        assertTrue(pending.committedIds().isEmpty());
        assertFalse(values.toString().contains("private-canary"));
    }

    @Test void rollbackCancellationAndShutdownReleaseCapacity() {
        assertTrue(pending.reserve(run, values));
        pending.discard(run);
        assertNull(pending.forClaim(run));
        assertTrue(pending.reserve(run, values));
        pending.committed(run);
        pending.discard(run);
        assertNull(pending.forClaim(run));
        for (int i=0; i<64; i++) assertTrue(pending.reserve(UUID.randomUUID(), values));
        assertFalse(pending.reserve(run, values));
        pending.clear();
        assertTrue(pending.reserve(run, values));
    }
}
