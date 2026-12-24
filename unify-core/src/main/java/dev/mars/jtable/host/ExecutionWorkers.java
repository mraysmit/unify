package dev.mars.jtable.host;

import dev.mars.jtable.definitions.Result;
import dev.mars.jtable.host.Configuration.Actor;
import dev.mars.jtable.host.ConfigurationStore.Lock;
import dev.mars.jtable.host.Runs.Claim;
import dev.mars.jtable.pipeline.execution.CsvPipeline;
import dev.mars.jtable.pipeline.execution.Endpoint;
import dev.mars.jtable.pipeline.execution.Recipe;

import java.util.Set;
import java.util.concurrent.*;

import static dev.mars.jtable.host.AccessPolicy.Action.EXECUTE;

/** A bounded number of pollers. The database is the only work queue. */
public final class ExecutionWorkers implements AutoCloseable {
    private static final Actor SYSTEM = new Actor(new HostContext.Principal("system:worker", "Worker"), Set.of());
    private final ConfigurationStore store;
    private final CsvPipeline processor;
    private final ScheduledExecutorService pool;

    public ExecutionWorkers(ConfigurationStore store, CsvPipeline processor, int count) {
        if (count < 1 || count > 16) throw new IllegalArgumentException("Use 1 to 16 execution workers");
        this.store = store;
        this.processor = processor;
        pool = Executors.newScheduledThreadPool(count + 1, Thread.ofPlatform().name("unify-worker-", 1).factory());
        for (int i = 0; i < count; i++) {
            pool.scheduleWithFixedDelay(() -> guarded(this::poll), 0, 250, TimeUnit.MILLISECONDS);
        }
        pool.scheduleWithFixedDelay(() -> guarded(() -> store.transaction(SYSTEM, Lock.WORKER, null, tx -> {
            tx.reap();
            return Result.ok(true);
        })), 0, 2, TimeUnit.SECONDS);
    }

    private static void guarded(Runnable action) {
        try {
            action.run();
        } catch (RuntimeException e) {
            // An interrupted or unacknowledged claim is reconciled by the lease reaper.
            System.getLogger(ExecutionWorkers.class.getName()).log(System.Logger.Level.WARNING,
                    "Worker operation failed ({0})", e.getClass().getSimpleName());
        }
    }

    private void poll() {
        var result = store.transaction(SYSTEM, Lock.WORKER, null, tx -> Result.ok(tx.claim()));
        if (!result.isOk()) return;
        Claim job = result.orElseThrow();
        if (job == null) return;
        var control = new JobControl(job);
        var caller = new Configuration(store, job.actor(), processor);
        record Plan(Recipe recipe, java.util.Map<Recipe.ConnectionPin, Endpoint> endpoints) {}
        var resolved = caller.check(job.scope(), EXECUTE, Lock.WORKER, (tx, policy) ->
                Runs.resolve(tx, job.scope(), job.run().pipelineId(), job.run().pipelineVersion()).map(version ->
                        new Plan(RunParameter.apply(version.recipe(), job.parameters()),
                                Connections.endpoints(tx, job.scope(), version.recipe()))));
        if (!resolved.isOk()) {
            store.transaction(SYSTEM, Lock.WORKER, null, tx -> Result.ok(tx.finish(job,
                    new RunStore.Metrics("FAILED", "NOT_STARTED", 0, 0, 0, null, "dependency-unavailable", 0, java.util.Map.of(), java.util.List.of()))));
            return;
        }
        var plan = resolved.orElseThrow();
        var output = processor.execute(job.scope().org(), job.scope().ns(), job.run().id(), control,
                plan.recipe(), null, plan.endpoints());
        var metrics = RunStore.Metrics.of(output);
        store.transaction(SYSTEM, Lock.WORKER, null, tx -> Result.ok(tx.finish(job, metrics)));
    }

    private final class JobControl implements CsvPipeline.Control {
        private final Claim job;
        private long next;
        private boolean checked;
        private String phase = "claim";

        @Override public void progress(String phase, int read, int written) {
            this.phase = phase;
            progress(read, written);
        }

        JobControl(Claim job) { this.job = job; }

        @Override public void progress(int read, int written) {
            if (!checked || System.nanoTime() - next >= 0) {
                update(read, written, false);
                next = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(250);
            }
        }

        @Override public void beforePublication(int read, int written) {
            update(read, written, true);
        }

        private void update(int read, int written, boolean publish) {
            var caller = new Configuration(store, job.actor(), processor);
            Result<Boolean> update = caller.check(job.scope(), EXECUTE, Lock.WORKER, (tx, policy) -> {
                if (!checked || publish) {
                    var pin = Runs.resolve(tx, job.scope(), job.run().pipelineId(), job.run().pipelineVersion());
                    if (!pin.isOk()) return Result.denied("EXECUTE", "reader");
                }
                return Result.ok(tx.heartbeat(job, read, written, publish, publish ? "publishing" : phase));
            });
            if (!update.isOk()) throw new IllegalStateException("No longer authorised or store unavailable");
            if (!update.orElseThrow()) throw new CsvPipeline.Cancelled();
            checked = true;
        }
    }

    @Override public void close() {
        pool.shutdownNow();
        try {
            if (!pool.awaitTermination(5, TimeUnit.SECONDS)) {
                System.getLogger(getClass().getName()).log(System.Logger.Level.WARNING, "Worker still stopping");
            }
        } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
    }
}
