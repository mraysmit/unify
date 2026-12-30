package dev.mars.unify.postgres;

import dev.mars.jtable.host.RunParameter;

import javax.crypto.KeyGenerator;
import javax.crypto.Mac;
import javax.crypto.SecretKey;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.*;

/** One bounded handoff per server instance. Only the SQL claim winner can take a job's inputs. */
final class PendingInputs {
    // Ordinary queued_parameters are JSON arrays. A marker contains only a random process identity.
    final String owner = "@" + UUID.randomUUID();
    private final Map<UUID, List<RunParameter>> entries = new HashMap<>();
    private final Set<UUID> committed = new HashSet<>();
    private final SecretKey retryKey;

    PendingInputs() {
        try {
            retryKey = KeyGenerator.getInstance("HmacSHA256").generateKey();
        } catch (GeneralSecurityException failure) {
            throw new IllegalStateException("Retry verification unavailable", failure);
        }
    }

    synchronized boolean reserve(UUID run, List<RunParameter> values) {
        if (entries.size() >= 64 || entries.containsKey(run)) return false;
        entries.put(run, List.copyOf(values));
        return true;
    }

    synchronized void committed(UUID run) {
        if (entries.containsKey(run)) committed.add(run);
    }

    synchronized Set<UUID> committedIds() { return Set.copyOf(committed); }

    synchronized List<RunParameter> forClaim(UUID run) { return entries.get(run); }

    synchronized void discard(UUID run) {
        committed.remove(run);
        entries.remove(run);
    }

    synchronized void clear() {
        entries.clear();
        committed.clear();
    }

    // The persisted verifier cannot be checked after process loss. Refuse ambiguous retries.
    byte[] verifier(UUID key, byte[] body, boolean sensitive) {
        try {
            if (!sensitive) return MessageDigest.getInstance("SHA-256").digest(body);
            var mac = Mac.getInstance("HmacSHA256");
            mac.init(retryKey);
            mac.update(key.toString().getBytes(StandardCharsets.US_ASCII));
            var tagged = new byte[33];
            tagged[0] = 1;
            mac.update(body);
            mac.doFinal(tagged, 1);
            return tagged;
        } catch (GeneralSecurityException failure) {
            throw new IllegalStateException("Retry verification unavailable", failure);
        }
    }
}
