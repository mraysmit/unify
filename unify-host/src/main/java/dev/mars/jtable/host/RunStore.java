package dev.mars.jtable.host;

import dev.mars.jtable.host.Configuration.*;
import dev.mars.jtable.host.Runs.*;
import dev.mars.jtable.pipeline.execution.CsvPipeline.Outcome;

import java.util.List;
import java.util.UUID;

/** Methods operate in the enclosing configuration transaction. No sample or output values cross this boundary. */
public interface RunStore {
    Run recordPreview(Scope scope, String actor, Draft draft, long elapsedMillis, Metrics result);
    Run submitted(UUID ns, String actor, UUID key);
    Run enqueue(Scope scope, Actor actor, UUID key, Version version);
    Run run(UUID ns, UUID id);
    List<Run> history(UUID ns, int limit, UUID before);
    Run cancel(UUID ns, UUID id);
    Claim claim();
    boolean heartbeat(Claim claim, int read, int written, boolean publish, String phase);
    boolean finish(Claim claim, Metrics result);
    void reap();

    record Metrics(String status, String destination, int read, int written, int rejected,
                   String engineVersion, String issue, int skipped) {
        public static Metrics of(Outcome outcome) {
            return new Metrics(outcome.status(), outcome.destination(), outcome.read(), outcome.written(),
                    outcome.rejected(), outcome.engineVersion(), outcome.issue(), outcome.skipped());
        }
    }
}
