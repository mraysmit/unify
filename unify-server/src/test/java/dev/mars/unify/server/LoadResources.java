package dev.mars.unify.server;

import jdk.jfr.consumer.RecordingFile;

import java.io.IOException;
import java.nio.file.*;
import java.nio.file.attribute.BasicFileAttributes;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;

import static org.junit.jupiter.api.Assertions.*;

/** Record memory, CPU load and GC pauses in the packaged JVM. Keep the recording outside measured storage. */
final class LoadResources implements AutoCloseable {
    private final Path root, temp, data;
    private final ScheduledExecutorService sampler = Executors.newSingleThreadScheduledExecutor();
    private ScheduledFuture<?> task;
    private long peakBytes;
    private Instant start;

    LoadResources(Path root, Path data) throws IOException {
        this.root = root;
        this.data = data;
        temp = Files.createDirectory(root.resolve("tmp"));
    }

    List<String> options() throws IOException {
        var config = Files.writeString(root.resolve("memory.jfc"),"""
                <?xml version="1.0" encoding="UTF-8"?>
                <configuration version="2.0" label="Load memory">
                  <event name="jdk.CPULoad">
                    <setting name="enabled">true</setting><setting name="period">100 ms</setting>
                  </event>
                  <event name="jdk.GCPhasePause"><setting name="enabled">true</setting></event>
                  <event name="jdk.GCHeapSummary"><setting name="enabled">true</setting></event>
                  <event name="jdk.ResidentSetSize">
                    <setting name="enabled">true</setting><setting name="period">100 ms</setting>
                  </event>
                  <event name="jdk.NativeMemoryUsage">
                    <setting name="enabled">true</setting><setting name="period">100 ms</setting>
                  </event>
                </configuration>
                """);
        return List.of("-Xms128m","-Xmx512m","-XX:ActiveProcessorCount=4","-Djava.io.tmpdir="+temp,
                "-XX:NativeMemoryTracking=summary","-XX:FlightRecorderOptions=repository="+root.resolve("jfr"),
                "-XX:StartFlightRecording=name=load,settings="+config);
    }

    void begin() throws IOException {
        long baseline = bytes(temp);
        start = Instant.now();
        task = sampler.scheduleWithFixedDelay(() -> {
            try {
                peakBytes = Math.max(peakBytes,bytes(data)+Math.max(0,bytes(temp)-baseline));
            } catch (IOException failure) { throw new java.io.UncheckedIOException(failure); }
        },0,10,TimeUnit.MILLISECONDS);
    }

    private long bytes(Path folder) throws IOException {
        long total = 0;
        try (var paths = Files.newDirectoryStream(folder)) {
            for (var path : paths) {
                if (folder.equals(data) && !path.toString().endsWith(".partial")) continue;
                try {
                    var attr = Files.readAttributes(path,BasicFileAttributes.class,LinkOption.NOFOLLOW_LINKS);
                    if (attr.isRegularFile()) total+=attr.size();
                    else if (attr.isDirectory()) total+=bytes(path);
                } catch (NoSuchFileException published) {
                    // Renamed between listing and stat.
                } catch (AccessDeniedException pending) {
                    // Windows can deny a metadata read during atomic publication. Only a vanished
                    // staging file is harmless. A persistent access error invalidates the sample.
                    if (!folder.equals(data)) throw pending;
                    java.util.concurrent.locks.LockSupport.parkNanos(TimeUnit.MILLISECONDS.toNanos(10));
                    if (!Files.notExists(path,LinkOption.NOFOLLOW_LINKS)) throw pending;
                }
            }
        }
        return total;
    }

    void finish(Process server, Map<String,Double> result) throws Exception {
        var end = Instant.now();
        sampler.shutdown();
        assertTrue(sampler.awaitTermination(5,TimeUnit.SECONDS));
        if (!task.isCancelled()) task.get();
        var file = root.resolve("memory.jfr");
        var command = new ProcessBuilder(Path.of(System.getProperty("java.home"),"bin","jcmd").toString(),
                Long.toString(server.pid()),"JFR.dump","name=load","filename="+file)
                .redirectErrorStream(true).redirectOutput(root.resolve("dump.log").toFile()).start();
        try {
            assertTrue(command.waitFor(20,TimeUnit.SECONDS));
            assertEquals(0,command.exitValue(),"JFR dump failed");
        } finally { if (command.isAlive()) command.destroyForcibly(); }
        long heap=0, rss=0, longestPause=0;
        var hostCpu = new DoubleSummaryStatistics();
        var nativeTags = new TreeMap<String,Long>();
        try (var recording = new RecordingFile(file)) {
            while (recording.hasMoreEvents()) {
                var e = recording.readEvent();
                if (e.getStartTime().isBefore(start) || e.getStartTime().isAfter(end)) continue;
                switch (e.getEventType().getName()) {
                    case "jdk.CPULoad" -> hostCpu.accept(e.getFloat("machineTotal")*100.0);
                    case "jdk.GCPhasePause" -> longestPause = Math.max(longestPause,e.getDuration().toNanos());
                    case "jdk.GCHeapSummary" -> heap = Math.max(heap,e.getLong("heapUsed"));
                    case "jdk.ResidentSetSize" -> rss = Math.max(rss,e.getLong("size"));
                    case "jdk.NativeMemoryUsage" -> nativeTags.merge(e.getString("type"),e.getLong("committed"),Math::max);
                }
            }
        }
        assertTrue(hostCpu.getCount()>0,"Missing host CPU samples");
        System.out.printf(Locale.ROOT,"Host CPU mean %.1f%% peak %.1f%% (%d samples), longest JVM GC pause %.2f ms%n",
                hostCpu.getAverage(),hostCpu.getMax(),hostCpu.getCount(),longestPause/1e6);
        assertNotNull(nativeTags.remove("Java Heap"),nativeTags::toString);
        result.put("nativeMiB",nativeTags.values().stream().mapToLong(Long::longValue).sum()/1048576.0);
        result.put("heapMiB",heap/1048576.0);
        result.put("rssMiB",rss/1048576.0);
        result.put("tempMiB",peakBytes/1048576.0);
    }

    @Override public void close() { sampler.shutdownNow(); }
}
