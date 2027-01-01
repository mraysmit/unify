package dev.mars.unify.server;

import org.openapitools.client.ApiClient;
import org.openapitools.client.api.*;
import org.openapitools.client.model.*;

import java.nio.file.Path;
import java.util.*;

import static org.junit.jupiter.api.Assertions.*;

/** Identical execution and preview contracts for direct and HTTPS measurements. */
abstract class CsvLoad extends PackagedNodes {
    static final int ROWS = 25_000, JOBS = 48, READERS = 4, PREVIEWS = 64;
    private static final String SAMPLE = csv(100);

    record Plan(String engine, UUID pipeline, Draft draft) {}

    Plan setup(ApiClient client, UUID ws, String engine) throws Exception {
        var api = new DesignResourceApi(client);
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

    static String csv(int rows) {
        var text = new StringBuilder("id,label\n");
        for (int i = 1; i<=rows; i++) text.append(i).append(",item-").append(i).append('\n');
        return text.toString();
    }

    record PreviewTiming(UUID id, String engine, double millis) {}

    private static final class PreviewTimes {
        final List<Double> roundTrips = new ArrayList<>(), recorded = new ArrayList<>(), remainder = new ArrayList<>();

        void add(double millis, double duration) {
            assertTrue(duration>=0 && duration<=millis,"Invalid preview duration");
            roundTrips.add(millis);
            recorded.add(duration);
            remainder.add(millis-duration);
        }

        void report(String engine) {
            System.out.printf(Locale.ROOT,"%s preview p95 ms %.2f recorded p95 ms %.2f remainder p95 ms %.2f%n",
                    engine,p95(roundTrips),p95(recorded),p95(remainder));
        }
    }

    // Join by the IDs returned over HTTP after the wave drains. Setup and warm-up rows
    // must never count towards the measured workload.
    double previewP95(List<PreviewTiming> timings) throws Exception {
        var pending = new HashMap<UUID,PreviewTiming>();
        var times = new ArrayList<Double>();
        for (var timing : timings) {
            assertNotNull(timing.id());
            assertNull(pending.put(timing.id(),timing),"Duplicate preview ID");
            times.add(timing.millis());
        }
        var engines = new TreeMap<String,PreviewTimes>();
        try (var db = database.createConnection("");
             var statement = db.prepareStatement("""
                     select id, engine, status, extract(epoch from ended_at-started_at)*1000 as duration_ms
                     from run_record where org=? and ns=? and mode='PREVIEW' and id=any(?)
                     """)) {
            statement.setObject(1,org);
            statement.setObject(2,ns);
            statement.setObject(3,pending.keySet().toArray(UUID[]::new));
            try (var rows = statement.executeQuery()) {
                while (rows.next()) {
                    var timing = pending.remove(rows.getObject("id",UUID.class));
                    assertNotNull(timing);
                    assertTrue(timing.engine().equalsIgnoreCase(rows.getString("engine")));
                    assertEquals("COMPLETED",rows.getString("status"));
                    double duration = rows.getDouble("duration_ms");
                    assertFalse(rows.wasNull());
                    engines.computeIfAbsent(timing.engine(),key -> new PreviewTimes()).add(timing.millis(),duration);
                }
            }
        }
        assertTrue(pending.isEmpty(),() -> "Missing preview history for "+pending.size()+" responses");
        engines.forEach((engine,values) -> values.report(engine));
        return p95(times);
    }

    PreviewTiming preview(RunResourceApi runs, UUID ws, Plan plan) throws Exception {
        var input = new PreviewInput().subject(plan.draft.getSubject()).revision(plan.draft.getRevision())
                .sample(SAMPLE).limit(100).resultLimit(100);
        long start = System.nanoTime();
        var response = runs.previewCsv(ws,ns,org,input);
        double millis = (System.nanoTime()-start)/1e6;
        assertEquals(SAMPLE,response.getSample().getCsv());
        return new PreviewTiming(response.getId(),plan.engine(),millis);
    }

    void assertProfile(Map<String,Double> result) throws Exception {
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

    static double p95(List<Double> values) {
        values.sort(Double::compare);
        return values.get((int)Math.ceil(values.size()*0.95)-1);
    }
}
