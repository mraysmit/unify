package dev.mars.unify.api;

import dev.mars.jtable.host.Configuration.Scope;
import dev.mars.jtable.host.RunParameter;
import dev.mars.jtable.host.Runs.PreviewPlan;
import jakarta.annotation.PostConstruct;
import jakarta.annotation.PreDestroy;
import jakarta.enterprise.context.ApplicationScoped;
import jakarta.inject.Inject;
import org.eclipse.microprofile.config.inject.ConfigProperty;

import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/** The draft revision pins the provider and connection. Include the effective source parameters in the key. */
@ApplicationScoped
class DesignSamples {
    static final String COOKIE = "UnifyDesign";
    record Owner(Scope scope, String actor, String subject, long revision, String binding, List<RunParameter> values) {
        static Owner of(Scope scope, String actor, String subject, long revision, String binding, PreviewPlan plan) {
            var values = plan.bindings().stream()
                    .filter(b -> binding == null || binding.equals(b.alias()))
                    .filter(b -> b.connection() != null && b.connection().query() != null)
                    .flatMap(b -> b.connection().query().parameters().stream()
                            .map(p -> new RunParameter(b.alias(), p.name(), p.value())))
                    .toList();
            return new Owner(scope, actor, subject, revision, binding, values);
        }
    }
    record Handle(UUID id, String session) {}
    private record Entry(Owner owner, Handle handle, String sample, long touched) {}
    private final LinkedHashMap<UUID,Entry> entries = new LinkedHashMap<>();
    private final java.util.concurrent.ScheduledExecutorService cleanup =
            Executors.newSingleThreadScheduledExecutor(Thread.ofPlatform().daemon(true).name("sample-expiry").factory());

    @Inject @ConfigProperty(name = "unify.samples.idle-timeout", defaultValue = "PT30M")
    Duration timeout;

    @PostConstruct void start() {
        if (timeout.isZero() || timeout.isNegative()) throw new IllegalArgumentException("Invalid sample idle timeout");
        cleanup.scheduleWithFixedDelay(this::expire, 1, 1, TimeUnit.MINUTES);
    }

    @PreDestroy synchronized void stop() {
        cleanup.shutdownNow();
        entries.clear();
    }

    private synchronized void expire() {
        long now = System.nanoTime();
        entries.values().removeIf(entry -> now - entry.touched() >= timeout.toNanos());
    }

    synchronized Handle put(Owner owner, String cookie, String sample) {
        expire();
        boolean known = entries.values().stream().anyMatch(entry -> entry.owner().actor().equals(owner.actor())
                && entry.handle().session().equals(cookie));
        String session = known ? cookie : UUID.randomUUID().toString();
        // Only a successful validation replaces a handle for this exact draft and session.
        entries.values().removeIf(entry -> entry.owner().equals(owner) && entry.handle().session().equals(session));
        if (entries.size() >= 64) entries.pollFirstEntry();
        var handle = new Handle(UUID.randomUUID(), session);
        entries.put(handle.id(), new Entry(owner, handle, sample, System.nanoTime()));
        return handle;
    }

    synchronized String get(Owner owner, String cookie, UUID id) {
        expire();
        var entry = entries.get(id);
        if (entry == null || !entry.owner().equals(owner) || !entry.handle().session().equals(cookie)) return null;
        entries.putLast(id, new Entry(owner, entry.handle(), entry.sample(), System.nanoTime()));
        return entry.sample();
    }

    synchronized void clear(Scope scope, String actor, String cookie) {
        entries.values().removeIf(entry -> entry.owner().scope().equals(scope) && entry.owner().actor().equals(actor)
                && entry.handle().session().equals(cookie));
    }
}
