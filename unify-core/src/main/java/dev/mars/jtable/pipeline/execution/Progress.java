package dev.mars.jtable.pipeline.execution;

import java.time.Duration;
import java.util.Objects;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.function.Consumer;

/** One independent, rate-limited subscription per operation. Slow readers only retain the latest snapshot. */
public final class Progress implements AutoCloseable {
    /** {@code stage} names the source or stage being worked on, and is absent before the first and after the last. */
    public record Snapshot(String phase, String stage, int completed, int total, int read, int written, int skipped, int rejected) {}
    private final ArrayBlockingQueue<Snapshot> pending = new ArrayBlockingQueue<>(1);
    private final Thread delivery;
    private volatile boolean cancelled;

    public Progress(Duration interval, Consumer<Snapshot> listener) {
        Objects.requireNonNull(listener);
        if (interval.isNegative() || interval.isZero()) throw new IllegalArgumentException("Invalid reporting interval");
        delivery = Thread.startVirtualThread(() -> {
            try {
                while (!Thread.currentThread().isInterrupted()) {
                    listener.accept(pending.take());
                    Thread.sleep(interval);
                }
            } catch (InterruptedException closed) {
                Thread.currentThread().interrupt();
            } catch (RuntimeException ignored) {
                // A failed observer detaches. It never owns the worker lease or destination.
            }
        });
    }

    void report(Snapshot snapshot) {
        if (cancelled) throw new CsvPipeline.Cancelled();
        if (!pending.offer(snapshot)) {
            pending.poll();
            pending.offer(snapshot);
        }
    }

    public void cancel() { cancelled = true; }
    @Override public void close() { delivery.interrupt(); }
}
