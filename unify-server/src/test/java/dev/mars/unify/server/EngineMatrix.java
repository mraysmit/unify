package dev.mars.unify.server;

import com.sun.net.httpserver.HttpServer;
import dev.mars.jtable.core.schema.*;
import dev.mars.jtable.engine.duckdb.DuckDbEngine;
import dev.mars.jtable.engine.sqlite.SqliteEngine;
import dev.mars.jtable.io.common.engine.*;
import dev.mars.jtable.io.common.stream.*;
import dev.mars.jtable.io.files.records.*;
import dev.mars.jtable.pipeline.selection.*;
import dev.mars.jtable.pipeline.selection.TestedUseCase.EngineRun;
import dev.mars.jtable.sql.PortableSql;

import java.io.*;
import java.net.*;
import java.nio.file.*;
import java.sql.DriverManager;
import java.util.*;
import java.util.stream.IntStream;

import static java.nio.charset.StandardCharsets.UTF_8;

/** Opt-in qualification worker. A fresh process measures a cold and then a warm operation. */
public final class EngineMatrix {
    private static final long MIB = 1L << 20;
    private static final TableSchema LOOKUP = schema(1);
    private static final String ROW = "[{\"c0\":\"a\"}]";
    record Run(String version, double startup, double elapsed, long heap, long disk, boolean budgetFailure,
               String output, long nativeBytes) {}

    static EngineRun summarise(List<Run> runs, String dataShape) {
        if (runs.size() < TestedUseCase.MINIMUM_RUNS) throw new IllegalArgumentException("Incomplete measurements");
        var times = runs.stream().mapToDouble(Run::elapsed).sorted().toArray();
        var first = runs.getFirst();
        if (runs.stream().anyMatch(r -> !first.version.equals(r.version)) ||
                runs.stream().filter(r -> !r.budgetFailure).map(Run::output).distinct().count() > 1)
            throw new IllegalArgumentException("Inconsistent engine or result");
        return new EngineRun(first.version, runs.stream().mapToDouble(Run::startup).average().orElseThrow(),
                times[(times.length-1)/2],times[(int)Math.ceil(times.length*.95)-1],times.length,
                runs.stream().mapToLong(Run::heap).max().orElseThrow(),
                runs.stream().mapToLong(Run::nativeBytes).max().orElseThrow(),
                runs.stream().mapToLong(Run::disk).max().orElseThrow(),runs.stream().anyMatch(Run::budgetFailure),
                dataShape);
    }

    static int columns(int size) { return size == 1000 ? 64 : size == 10000 ? 16 : 4; }
    static int lookups(ShapeClass shape) {
        return switch(shape) {
            case JOIN, JOIN_AGGREGATE -> 1;
            case MULTI_JOIN -> 3;
            default -> 0;
        };
    }
    static TableSchema schema(int n) {
        return TableSchema.of(IntStream.range(0,n).mapToObj(i ->
                ColumnDefinition.nullable("c"+i, LogicalType.STRING)).toList());
    }

    static Path fixture(Path dir, int size, int extra) throws IOException {
        Path path = dir.resolve("facts-"+size+"-"+extra+".csv");
        if (Files.exists(path)) return path;
        var tmp = Files.createTempFile(dir,"facts-", ".tmp");
        int width = columns(size);
        try (var out = Files.newBufferedWriter(tmp)) {
            out.write(String.join(",",schema(width).columns().stream().map(ColumnDefinition::name).toList())+"\n");
            var payload = "x".repeat(size == 1000 || size == 10000000 ? 128 : 1);
            String suffix = ",b," + payload + ",d".repeat(width-3) + "\n";
            for (int i=0;i<size-extra;i++) {
                out.write(i%2==0 ? 'a':'z');
                out.write(suffix);
            }
        }
        try { Files.move(tmp,path); }
        catch (FileAlreadyExistsException raced) { Files.delete(tmp); }
        return path;
    }

    private static String sql(ShapeClass shape) {
        return switch(shape) {
            case SCAN -> "select c0 from Facts where c0 = 'a' limit 3";
            case SORT -> "select c0 from Facts order by c0 desc limit 3";
            case AGGREGATE -> "select count(*) as n from Facts";
            case JOIN -> "select f.c0 from Facts f left join Codes k on f.c0=k.c0 order by f.c0 limit 3";
            case JOIN_AGGREGATE -> "select count(*) as n from Facts f join Codes k on f.c0=k.c0";
            case MULTI_JOIN -> "select f.c0 from Facts f join Codes k on f.c0=k.c0 join Rates r on f.c0=r.c0 "
                    + "join Labels l on f.c0=l.c0 limit 3";
        };
    }

    private static String expected(ShapeClass shape,int size) {
        return switch(shape) {
            case SORT -> "c0\nz\nz\nz\n";
            case JOIN_AGGREGATE -> "n\n"+size/2+"\n";
            case AGGREGATE -> "n\n"+size+"\n";
            default -> "c0\na\na\na\n";
        };
    }

    static Run run(Path dir, String name, ShapeClass shape, int size, boolean constrained) throws Exception {
        int extra = lookups(shape);
        var facts = fixture(dir,size,extra);
        var schemas = new LinkedHashMap<String,TableSchema>();
        schemas.put("Facts",schema(columns(size)));
        if (extra > 0) schemas.put("Codes",LOOKUP);
        if (extra == 3) { schemas.put("Rates",LOOKUP); schemas.put("Labels",LOOKUP); }
        var plan = PortableSql.compile(schemas,sql(shape),List.of());
        var endpoint = extra == 3 ? http() : null;
        Path output = dir.resolve(UUID.randomUUID()+".csv");
        long start = System.nanoTime(), opened, finish, disk = 0;
        String version;
        boolean exceeded = false;
        try (ExecutionEngine engine = name.equals("sqlite") ? SqliteEngine.inMemory((constrained? 16:64)*MIB)
                : DuckDbEngine.restricted(constrained ? 32 : 128)) {
            opened = System.nanoTime();
            version = engine.version();
            var tables = new LinkedHashMap<String,DatasetHandle>();
            try {
                if (extra > 0) try (var input = JdbcRecords.read(DriverManager.getConnection("jdbc:h2:mem:"),
                        Connector.of("H2"), LOOKUP, "SELECT 'a' AS \"c0\"", List.of())) {
                    tables.put("Codes",engine.load("Codes",input));
                }
                if (extra == 3) {
                    var url = URI.create("http://127.0.0.1:"+endpoint.getAddress().getPort()+"/");
                    try (var input = new HttpInput(url,Map.of(),null,5000,15000)
                            .stage(dir,Connector.of("HTTP_JSON"),LOOKUP,()->{})) {
                        disk = ROW.getBytes(UTF_8).length;
                        tables.put("Rates",engine.load("Rates",input));
                    }
                    try (var input = new CsvRecordSource(new StringReader("c0\na\n"))) {
                        tables.put("Labels",engine.load("Labels",input));
                    }
                }
                try (var input = DocumentRecords.open(Files.newBufferedReader(facts),Connector.CSV,schemas.get("Facts"),512)) {
                    tables.put("Facts",engine.load("Facts",input));
                }
                if (tables.values().stream().mapToLong(DatasetHandle::rowCount).sum()!=size)
                    throw new IOException("Source count changed");
                var result = plan.execute(engine,"ResultRows",tables,List.of(),4L*size);
                try (var source = engine.scan(result,128);
                     var sink = DocumentWriter.stage(output,result.schema(),Connector.CSV)) {
                    RecordBatch batch;
                    while ((batch = source.nextBatch()) != null) sink.write(batch);
                    sink.complete();
                }
            } catch (IOException e) {
                if (!budget(e)) throw e;
                exceeded = true;
            }
            finish = System.nanoTime();
        } finally {
            if (endpoint != null) endpoint.stop(0);
        }
        if (exceeded && Files.exists(output)) throw new IOException("Published after budget failure");
        String result = exceeded ? "" : Files.readString(output);
        if (!exceeded && !result.equals(expected(shape,size))) throw new IOException("Wrong output: "+result);
        disk = Math.max(disk,result.getBytes(UTF_8).length);
        Files.deleteIfExists(output);
        System.gc();
        var vm = Runtime.getRuntime();
        return new Run(version,(opened-start)/1e6,(finish-start)/1e6,vm.totalMemory()-vm.freeMemory(),
                disk,exceeded,result,0);
    }

    private static boolean budget(Throwable e) {
        for (;e!=null;e=e.getCause()) {
            String msg = String.valueOf(e.getMessage()).toLowerCase(Locale.ROOT);
            if (msg.contains("sqlite memory cap") || msg.contains("sqlite_full") || msg.contains("out of memory error")
                    || msg.contains("memory limit") || msg.contains("max_temp_directory_size")) return true;
        }
        return false;
    }

    private static HttpServer http() throws IOException {
        var server = HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        server.createContext("/", exchange -> {
            try (exchange) {
                exchange.getResponseHeaders().add("Content-Type","application/json");
                exchange.sendResponseHeaders(200,0);
                exchange.getResponseBody().write(ROW.getBytes(UTF_8));
            }
        });
        server.start();
        return server;
    }

    private static SelectionProfile profile(Path dir, String version) throws IOException {
        var json = new tools.jackson.databind.ObjectMapper();
        var cases = new ArrayList<TestedUseCase>();
        var versions = new TreeMap<String,SelectionProfile.VersionRange>();
        String os = System.getProperty("os.name");
        for (var shape : ShapeClass.values()) for (var budget : SelectionInputs.BudgetClass.values())
            for (int size : List.of(1000,10000,100000,1000000,10000000)) {
                String id = shape+"-"+size+"-"+budget;
                String width = switch (columns(size)) { case 4 -> "narrow"; case 16 -> "medium"; default -> "wide"; };
                String sources = switch (lookups(shape)) {
                    case 3 -> "file+jdbc+http+file";
                    case 1 -> "file+jdbc";
                    default -> "file";
                };
                String data = "Facts: "+(size-lookups(shape))+" x "+columns(size)+" STRING, "
                        +(size == 1000 || size == 10000000 ? 128 : 1)+"-byte payload, "+lookups(shape)+" singleton lookups";
                for (var state : SelectionInputs.EngineState.values()) {
                    var results = new TreeMap<String,EngineRun>();
                    for (var engine : List.of("sqlite","duckdb")) {
                        var measurements = new ArrayList<Run>();
                        for (int round=1;round<=TestedUseCase.MINIMUM_RUNS;round++) {
                            var file = dir.resolve(id+"-"+engine+"-"+round+".json");
                            var pair = json.readValue(Files.readString(file),Run[].class);
                            if (pair.length != 2) throw new IOException("Missing state in "+file);
                            Run run = pair[state.ordinal()];
                            if (run.nativeBytes <= 0 || run.heap <= 0 || run.elapsed < run.startup
                                    || !run.output.equals(run.budgetFailure ? "" : expected(shape,size)))
                                throw new IOException("Invalid measurement in "+file);
                            measurements.add(run);
                        }
                        var summary = summarise(measurements,data);
                        var range = new SelectionProfile.VersionRange(summary.engineVersion(),summary.engineVersion());
                        if (!range.equals(versions.computeIfAbsent(engine, ignored -> range)))
                            throw new IOException("Engine version changed: "+engine);
                        results.put(engine,summary);
                    }
                    cases.add(new TestedUseCase(id+"-"+state,sql(shape),shape,size,width,sources,state,budget,os,results));
                }
            }
        var profile = ProfileDerivation.derive("unify-windows-jdk25",version,
                "scripts/measure-engines.ps1, JDK "+Runtime.version()+", "+System.getProperty("os.arch"),
                List.of(os),versions,.10,new SelectionProfile.Budgets(64*MIB,128*MIB,0),widths(),cases);
        var gaps = ReleaseCheck.qualification(profile,cases);
        if (!gaps.isEmpty()) throw new IllegalStateException(gaps.toString());
        return profile;
    }

    // Calibrate the counted-source fallback from the canonical interchange representation.
    private static Map<LogicalType,Long> widths() {
        var widths = new EnumMap<LogicalType,Long>(LogicalType.class);
        for (var entry : Map.of(
                LogicalType.STRING, List.of("a","b","x","d","x".repeat(128)),
                LogicalType.INT32, List.of(0,1000,10000000,-2147483648),
                LogicalType.DOUBLE, List.of(1.5,0.125,99999.5),
                LogicalType.BOOLEAN, List.of(true,false),
                LogicalType.DATE, List.of(java.time.LocalDate.of(2026,12,27)),
                LogicalType.TIME, List.of(java.time.LocalTime.of(12,34,56)),
                LogicalType.LOCAL_DATETIME, List.of(java.time.LocalDateTime.of(2026,12,27,12,34,56))).entrySet()) {
            long bytes = 0;
            for (var value : entry.getValue()) bytes += ValueNormalizer.toText(value).getBytes(UTF_8).length;
            widths.put(entry.getKey(),Math.ceilDiv(bytes,entry.getValue().size()));
        }
        return widths;
    }

    public static void main(String[] args) throws Exception {
        if (args.length > 5) {
            System.out.println("READY");
            System.in.read();
        }
        var json = new tools.jackson.databind.ObjectMapper();
        var dir = Path.of(args[0]);
        if ("compare".equals(args[1])) {
            var baseline = SelectionProfile.parse(Files.readString(Path.of(args[2])));
            var candidate = SelectionProfile.parse(Files.readString(dir.resolve("profile.json")));
            var issues = ReleaseCheck.qualification(baseline, List.copyOf(candidate.testedUseCases().values()));
            if (!issues.isEmpty()) {
                issues.forEach(System.err::println);
                throw new IllegalStateException("Review " + issues.size() + " differences from " + baseline.version());
            }
            System.out.println("Measurements agree with " + baseline.version());
            return;
        }
        if ("profile".equals(args[1])) {
            var result = profile(dir,args[2]);
            var file = dir.resolve("profile.json");
            Files.writeString(file,result.toJson());
            System.out.println(result.testedUseCases().size()+" measured cases, "+result.useCases().size()+" ranges: "+file);
            return;
        }
        if ("prepare".equals(args[1])) {
            for (int size : List.of(1000,10000,100000,1000000,10000000))
                for (int extra : List.of(0,1,3)) fixture(dir,size,extra);
            return;
        }
        for (var state : SelectionInputs.EngineState.values()) {
            var run = run(dir,args[1],ShapeClass.valueOf(args[2]),Integer.parseInt(args[3]),args[4].equals("CONSTRAINED"));
            System.out.println(state+" "+json.writeValueAsString(run));
            if (args.length > 5) System.in.read();
        }
    }
}
