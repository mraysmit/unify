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
class ServerLoadCheck extends PackagedNodes {
    private static final int ROWS = 25_000, JOBS = 48, READERS = 4, PREVIEWS = 64;
    private static final String SAMPLE = csv(100);

    @Test @Timeout(180)
    void concurrentPreviewsAndExecutions() throws Exception {
        var input = csv(ROWS);
        Files.createDirectories(folder());
        Files.writeString(folder().resolve("input.csv"),input);
        try (var resources = new LoadResources(root,folder());
             var node = new Node("load",database.getJdbcUrl(),"target/quarkus-app/quarkus-run.jar",2,resources.options())) {
            installMonitor();
            var workspace = new AdministrationResourceApi(node.client).contexts().getFirst().getWorkspace().getId();
            var plans = List.of(setup(node,workspace,"sqlite"),setup(node,workspace,"duckdb"));
            for (var plan : plans) preview(node,workspace,plan);
            node.health("ready",200);
            resources.begin();
            var result = exercise(node,workspace,plans);
            resources.finish(node.process,result);
            assertEquals("OK queue=0 expired=0 unknown=0",monitor(1,0));
            node.health("ready",200);
            overLimit(node,plans,workspace);
            System.out.println("P07 "+json.writeValueAsString(result));
            for (String key : List.of("previewP95Ms","queueP95Ms","jobsPerSecond","heapMiB","nativeMiB","rssMiB","tempMiB"))
                assertTrue(result.getOrDefault(key,0.0)>0,"Missing measurement: "+key);
            var profile = Path.of("../data/qualification/server-windows-11-jdk25.json");
            var limits = json.readTree(profile.toFile()).required("limits");
            assertEquals(result.keySet(),Set.copyOf(limits.propertyNames()));
            assertAll("Packaged server load",result.entrySet().stream().map(metric -> () -> {
                String key = metric.getKey();
                double limit = limits.required(key).doubleValue();
                assertTrue(limit>0,"Invalid limit for "+key);
                double actual = metric.getValue();
                boolean minimum = key.equals("jobsPerSecond");
                assertTrue(minimum ? actual>=limit : actual<=limit,
                        key+" measured "+actual+", expected "+(minimum ? "at least " : "at most ")+limit);
            }));
        }
    }

    private void overLimit(Node node, List<Plan> plans, UUID workspace) throws Exception {
        // Exclude deliberate failures from the normal load measurements.
        Files.writeString(folder().resolve("input.csv"),csv(250_001));
        for (var plan : plans) {
            var input = new ExecutionInput().pipelineId(plan.pipeline).version(1).submissionKey(UUID.randomUUID());
            var id = node.runs.submitExecution(ns,org,input).getId();
            var run = terminal(node,id,System.nanoTime());
            assertEquals("FAILED",run.getStatus());
            assertEquals("row-limit-failed",run.getIssue());
            assertEquals("NOT_STARTED",run.getDestination());
            assertFalse(Files.exists(output(id)));
            preview(node,workspace,plan);
        }
        try (var files = Files.list(folder())) { assertEquals(JOBS+1,files.count()); }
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

    private record Plan(String engine, UUID pipeline, Draft draft) {}

    private Plan setup(Node node, UUID ws, String engine) throws Exception {
        var api = new DesignResourceApi(node.client);
        var reader = api.registerProvider(ns,org,new ProviderInput().name("Data "+engine).kind("READER_PROVIDER")
                .description("").category("Files").connector("CSV")).getId();
        var recipe = json.readValue("""
                {"engine":"%s","bindings":[{"alias":"SourceRows","providerId":"%s","version":1,
                 "source":{"format":"CSV"},"fields":[{"name":"id","type":"INT32","nullable":false},
                 {"name":"label","type":"STRING","nullable":false}]}],
                 "stages":[{"kind":"OUTPUT","name":"Report","inputs":["SourceRows"],
                 "statement":"select id, label from SourceRows order by id","rejectInvalid":false}]}
                """.formatted(engine,reader),Recipe.class);
        var design = new Design().name("Execution "+engine).description("").readerId(reader).readerVersion(1).recipe(recipe);
        var request = new DraftInput().baseVersion(0).design(design);
        var draft = api.applyDraft("new:"+UUID.randomUUID(),ws,ns,org,request,"\"0\"");
        var saved = api.saveDraft(draft.getSubject(),ws,ns,org,new SaveInput().sample(SAMPLE),"\""+draft.getRevision()+"\"");
        design.name("Preview "+engine);
        var preview = api.applyDraft("new:"+UUID.randomUUID(),ws,ns,org,request,"\"0\"");
        return new Plan(engine,UUID.fromString(saved.getSubject().substring("pipeline:".length())),preview);
    }

    private static String csv(int rows) {
        var text = new StringBuilder("id,label\n");
        for (int i = 1; i<=rows; i++) text.append(i).append(",item-").append(i).append('\n');
        return text.toString();
    }

    private double preview(Node node, UUID ws, Plan plan) throws Exception {
        var input = new PreviewInput().subject(plan.draft.getSubject()).revision(plan.draft.getRevision())
                .sample(SAMPLE).limit(100).resultLimit(100);
        long start = System.nanoTime();
        var sample = node.runs.previewCsv(ws,ns,org,input).getSample();
        double millis = (System.nanoTime()-start)/1e6;
        assertEquals(SAMPLE,sample.getCsv());
        return millis;
    }

    private Map<String,Double> exercise(Node node, UUID workspace, List<Plan> plans) throws Exception {
        List<Double> previews = new ArrayList<>(), waits = new ArrayList<>();
        var jobs = new LinkedHashMap<UUID,Plan>();
        var gate = new CyclicBarrier(READERS+1);
        double elapsed;
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            var readers = new ArrayList<Future<List<Double>>>();
            for (int i=0;i<READERS;i++) {
                var plan = plans.get(i%2);
                readers.add(pool.submit(() -> {
                    gate.await(10,TimeUnit.SECONDS);
                    var times = new ArrayList<Double>();
                    for (int n=0;n<PREVIEWS;n++) times.add(preview(node,workspace,plan));
                    return times;
                }));
            }
            gate.await(10,TimeUnit.SECONDS);
            long start = System.nanoTime();
            for (int i=0;i<JOBS;i++) {
                var plan = plans.get(i%2);
                var request = new ExecutionInput().pipelineId(plan.pipeline).version(1).submissionKey(UUID.randomUUID());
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
                assertTrue(entry.getValue().engine.equalsIgnoreCase(run.getEngine()));
                assertEquals(ROWS,run.getRecordsRead());
                assertEquals(ROWS,run.getRecordsWritten());
                waits.add(Duration.between(Instant.parse(run.getSubmittedAt()),Instant.parse(run.getStartedAt())).toNanos()/1e6);
            }
            elapsed = (System.nanoTime()-start)/1e9;
            for (var reader : readers) previews.addAll(reader.get(30,TimeUnit.SECONDS));
        }
        for (var id : jobs.keySet()) assertEquals(-1L,Files.mismatch(folder().resolve("input.csv"),output(id)));
        try (var files = Files.list(folder())) { assertEquals(JOBS+1,files.count()); }
        var result = new TreeMap<String,Double>();
        result.put("previewP95Ms",p95(previews));
        result.put("queueP95Ms",p95(waits));
        result.put("jobsPerSecond",JOBS/elapsed);
        return result;
    }

    private static double p95(List<Double> values) {
        values.sort(Double::compare);
        return values.get((int)Math.ceil(values.size()*0.95)-1);
    }
}
