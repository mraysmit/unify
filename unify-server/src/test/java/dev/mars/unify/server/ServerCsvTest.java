package dev.mars.unify.server;

import dev.mars.jtable.pipeline.execution.CsvPipeline;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Set;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class ServerCsvTest {
    @TempDir Path root;
    private final UUID org = UUID.randomUUID(), ns = UUID.randomUUID(), id = UUID.randomUUID();

    private CsvPipeline pipeline() {
        return new CsvPipeline(new ServerCsv(root));
    }

    @Test void previewPreservesTextAndStopsBeforeAnInvalidSixthRecord() throws IOException {
        String csv = "id,value\n001,9007199254740993.0001\n002,\\N\n003,\"\\N\"\n004,\"a,b\"\n005,\"a\nb\"\n";
        var result = pipeline().preview(csv + "006,invalid,extra\n", null, null, null, 5);
        assertEquals("COMPLETED", result.status(), result.issue());
        assertEquals("NOT_STARTED", result.destination());
        assertEquals(csv, result.preview().csv());
        assertNull(result.preview().rows().get(1).get(1));
        assertEquals("\\N", result.preview().rows().get(2).get(1));
        assertTrue(result.preview().limitReached());
        try (var files = Files.list(root)) { assertEquals(0, files.count()); }
    }

    @Test void rejectsOversizeOrMalformedSamplesWithoutEchoingInput() {
        String wide = String.join(",", java.util.stream.IntStream.range(0, 129).mapToObj(i -> "c" + i).toList());
        for (String csv : List.of("id\n" + "字".repeat(90000), "id\n" + "x".repeat(32769), wide,
                "id,name\nprivate-value\n", "id\n\"private-value")) {
            var result = pipeline().preview(csv);
            assertEquals("FAILED", result.status());
            assertNull(result.preview());
            assertFalse(result.issue().contains("private-value"));
        }
    }

    @Test void publicationNeverOverwritesAConcurrentCreatorAndCleansStaging() throws IOException {
        var dir = Files.createDirectories(root.resolve(org.toString()).resolve(ns.toString()));
        var input = Files.writeString(dir.resolve("input.csv"), "id\n1\n");
        var output = dir.resolve(id + ".csv");
        var result = pipeline().execute(org, ns, id, control(() -> {
            try { Files.writeString(output, "existing"); }
            catch (IOException e) { throw new UncheckedIOException(e); }
        }));
        assertEquals("FAILED", result.status());
        assertEquals("existing", Files.readString(output));
        try (var files = Files.list(dir)) { assertEquals(Set.of(input, output), Set.copyOf(files.toList())); }
    }

    @Test void cancellationAtPublicationRemovesThePreparedFile() throws IOException {
        var dir = Files.createDirectories(root.resolve(org.toString()).resolve(ns.toString()));
        var input = Files.writeString(dir.resolve("input.csv"), "id\n1\n");
        var result = pipeline().execute(org, ns, id, control(() -> { throw new CsvPipeline.Cancelled(); }));
        assertEquals("CANCELLED", result.status());
        assertEquals(1, result.written());
        assertEquals("NOT_STARTED", result.destination());
        try (var files = Files.list(dir)) { assertEquals(List.of(input), files.toList()); }
    }

    private static CsvPipeline.Control control(Runnable publish) {
        return new CsvPipeline.Control() {
            @Override public void progress(int read, int written) {}
            @Override public void beforePublication(int read, int written) { publish.run(); }
        };
    }
}
