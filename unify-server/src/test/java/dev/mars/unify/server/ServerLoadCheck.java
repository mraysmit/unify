package dev.mars.unify.server;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.openapitools.client.api.*;
import org.openapitools.client.model.*;

import java.nio.file.*;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;

import static org.junit.jupiter.api.Assertions.*;

/** Opt-in P07 workload. A fresh JVM and database are used for each independent measurement. */
class ServerLoadCheck extends CsvLoad {

    @Test @Timeout(120)
    void rejectsMissingPreviewHistory() throws Exception {
        try (var node = new Node("history",database.getJdbcUrl())) {
            var workspace = new AdministrationResourceApi(node.client).contexts().getFirst().getWorkspace().getId();
            var plan = setup(node.client,workspace,"duckdb");
            var measured = preview(node.runs,workspace,plan);
            // A second, unmeasured preview must not stand in for the missing one.
            preview(node.runs,workspace,plan);
            var times = List.of(measured);
            assertEquals(measured.millis(),previewP95(times));
            try (var db = database.createConnection("");
                 var remove = db.prepareStatement("delete from run_record where mode='PREVIEW' and id=?")) {
                remove.setObject(1,measured.id());
                assertEquals(1,remove.executeUpdate());
            }
            var failure = assertThrows(AssertionError.class,() -> previewP95(times));
            assertTrue(failure.getMessage().contains("Missing preview history"),failure::getMessage);
        }
    }

    @Test @Timeout(600)
    void concurrentPreviewsAndExecutions() throws Exception {
        var input = csv(ROWS);
        Files.createDirectories(folder());
        Files.writeString(folder().resolve("input.csv"),input);
        try (var resources = new LoadResources(root,folder());
             var node = new Node("load",database.getJdbcUrl(),"target/quarkus-app/quarkus-run.jar",2,resources.options())) {
            installMonitor();
            var workspace = new AdministrationResourceApi(node.client).contexts().getFirst().getWorkspace().getId();
            var plans = List.of(setup(node.client,workspace,"sqlite"),setup(node.client,workspace,"duckdb"));
            for (var plan : plans) preview(node.runs,workspace,plan);
            node.health("ready",200);
            int waves = Integer.parseInt(System.getProperty("unify.load.waves","1"));
            assertTrue(waves>=1 && waves<=10,"Choose 1 to 10 load waves");
            resources.begin();
            var result = new TreeMap<String,Double>();
            for (int wave=1; wave<=waves; wave++) {
                var metrics = exercise(node,workspace,plans,wave);
                System.out.println("Wave "+wave+" "+json.writeValueAsString(metrics));
                // A fast wave cannot offset a slow one.
                metrics.forEach((key,value) -> result.merge(key,value,
                        key.equals("jobsPerSecond") ? Math::min : Math::max));
                assertEquals("OK queue=0 expired=0 unknown=0",monitor(1,0));
                node.health("ready",200);
            }
            resources.finish(node.process,result);
            overLimit(node,plans,workspace,waves*JOBS);
            System.out.println("P07 "+json.writeValueAsString(result));
            assertProfile(result);
        }
    }

    private void overLimit(Node node, List<Plan> plans, UUID workspace, int completed) throws Exception {
        // Exclude deliberate failures from the normal load measurements.
        Files.writeString(folder().resolve("input.csv"),csv(250_001));
        for (var plan : plans) {
            var input = new ExecutionInput().pipelineId(plan.pipeline()).version(1).submissionKey(UUID.randomUUID());
            var id = node.runs.submitExecution(ns,org,input).getId();
            var run = terminal(node,id,System.nanoTime());
            assertEquals("FAILED",run.getStatus());
            assertEquals("row-limit-failed",run.getIssue());
            assertEquals("NOT_STARTED",run.getDestination());
            assertFalse(Files.exists(output(id)));
            preview(node.runs,workspace,plan);
        }
        try (var files = Files.list(folder())) { assertEquals(completed+1,files.count()); }
        node.health("ready",200);
    }

    private Run terminal(Node node, UUID id, long start) throws Exception {
        do {
            var run = node.runs.getRun(id,ns,org);
            if (run.getEndedAt()!=null) return run;
            Thread.sleep(50);
        } while (System.nanoTime()-start<TimeUnit.SECONDS.toNanos(90));
        return fail("Execution backlog did not drain");
    }

    private Map<String,Double> exercise(Node node, UUID workspace, List<Plan> plans, int wave) throws Exception {
        var previews = new ArrayList<PreviewTiming>();
        var waits = new ArrayList<Double>();
        var jobs = new LinkedHashMap<UUID,Plan>();
        var gate = new CyclicBarrier(READERS+1);
        double elapsed;
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var readers = new ArrayList<Future<List<PreviewTiming>>>();
            for (int i=0;i<READERS;i++) {
                var plan = plans.get(i%plans.size());
                readers.add(pool.submit(() -> {
                    gate.await(10,TimeUnit.SECONDS);
                    var times = new ArrayList<PreviewTiming>();
                    for (int n=0;n<PREVIEWS;n++) times.add(preview(node.runs,workspace,plan));
                    return times;
                }));
            }
            gate.await(10,TimeUnit.SECONDS);
            long start = System.nanoTime();
            for (int i=0;i<JOBS;i++) {
                var plan = plans.get(i%plans.size());
                var request = new ExecutionInput().pipelineId(plan.pipeline()).version(1).submissionKey(UUID.randomUUID());
                assertNull(jobs.put(node.runs.submitExecution(ns,org,request).getId(),plan));
            }
            node.health("ready",200);
            assertEquals("OK queue=0 expired=0 unknown=0",monitor(60,0));
            // With two polling workers a burst of 48 jobs should briefly trip a one-second diagnostic threshold.
            long checkAfter = start+TimeUnit.MILLISECONDS.toNanos(1600);
            TimeUnit.NANOSECONDS.sleep(Math.max(0,checkAfter-System.nanoTime()));
            assertTrue(monitor(1,2).matches("CRITICAL queue=[1-9][0-9]* expired=0 unknown=0"));
            for (var entry : jobs.entrySet()) {
                var run = terminal(node,entry.getKey(),start);
                assertEquals("COMPLETED",run.getStatus(),run.getIssue());
                assertEquals("COMMITTED",run.getDestination());
                assertTrue(entry.getValue().engine().equalsIgnoreCase(run.getEngine()));
                assertEquals(ROWS,run.getRecordsRead());
                assertEquals(ROWS,run.getRecordsWritten());
                waits.add(Duration.between(Instant.parse(run.getSubmittedAt()),Instant.parse(run.getStartedAt())).toNanos()/1e6);
            }
            elapsed = (System.nanoTime()-start)/1e9;
            for (var reader : readers) previews.addAll(reader.get(30,TimeUnit.SECONDS));
        }
        for (var id : jobs.keySet()) assertEquals(-1L,Files.mismatch(folder().resolve("input.csv"),output(id)));
        try (var files = Files.list(folder())) { assertEquals(wave*JOBS+1,files.count()); }
        var result = new TreeMap<String,Double>();
        assertEquals(READERS*PREVIEWS,previews.size());
        result.put("previewP95Ms",previewP95(previews));
        result.put("queueP95Ms",p95(waits));
        result.put("jobsPerSecond",JOBS/elapsed);
        return result;
    }
}
