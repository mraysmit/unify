package dev.mars.unify.postgres;

import dev.mars.jtable.host.RunParameter;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.Test;
import static org.junit.jupiter.api.Assertions.*;

class PendingInputsTest {
    private final PendingInputs pending = new PendingInputs();
    private final UUID run = UUID.randomUUID();
    private final List<RunParameter> values = List.of(new RunParameter("Filter","name","private-canary"));

    @Test void onlyOneClaimReceivesInputs() throws Exception {
        assertTrue(pending.reserve(run, values));
        assertFalse(pending.reserve(run, List.of()));
        assertTrue(pending.committedIds().isEmpty());
        pending.committed(run);
        assertEquals(Set.of(run), pending.committedIds());
        assertNull(new PendingInputs().take(run));
        try (var workers = Executors.newVirtualThreadPerTaskExecutor()) {
            var claims = new ArrayList<Future<List<RunParameter>>>();
            for (int i=0; i<12; i++) claims.add(workers.submit(() -> pending.take(run)));
            int delivered = 0;
            for (var claim : claims) if (claim.get() != null) {
                assertEquals(values, claim.get());
                delivered++;
            }
            assertEquals(1, delivered);
        }
        assertTrue(pending.committedIds().isEmpty());
        assertFalse(values.toString().contains("private-canary"));
    }

    @Test void rollbackCancellationAndShutdownReleaseCapacity() {
        assertTrue(pending.reserve(run, values));
        pending.discard(run);
        assertNull(pending.take(run));
        assertTrue(pending.reserve(run, values));
        pending.committed(run);
        pending.discard(run);
        assertNull(pending.take(run));
        for (int i=0; i<64; i++) assertTrue(pending.reserve(UUID.randomUUID(), values));
        assertFalse(pending.reserve(run, values));
        pending.clear();
        assertTrue(pending.reserve(run, values));
    }
}
