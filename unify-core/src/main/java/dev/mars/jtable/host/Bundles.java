package dev.mars.jtable.host;

import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import dev.mars.jtable.definitions.*;
import dev.mars.jtable.definitions.DefinitionStore.StoredVersion;
import dev.mars.jtable.host.Configuration.*;
import dev.mars.jtable.host.ConfigurationStore.Session;
import dev.mars.jtable.host.Connections.ConnectionSettings;
import dev.mars.jtable.io.common.stream.Connector;
import dev.mars.jtable.pipeline.execution.*;

import java.util.*;
import static dev.mars.jtable.host.Configuration.*;
import static dev.mars.jtable.host.ConfigurationStore.Lock.*;
import static dev.mars.jtable.host.AccessPolicy.Action.*;
import static dev.mars.jtable.definitions.DefinitionKind.*;

/** A closed metadata graph. Referenced versions retain their numbers under fresh target identities. */
public record Bundles(Configuration service) {
    public record Pin(UUID id, int version) {
        VersionRef ref() {
            if (id == null || version < 1 || version == Integer.MAX_VALUE) throw new IllegalArgumentException();
            return new VersionRef(new DefinitionId(id),version);
        }
        Pin remap(Map<UUID,UUID> ids) { return new Pin(ids.get(id),version); }
        static Pin of(VersionRef ref) { return new Pin(ref.definition().value(),ref.version()); }
    }
    public record Resource(Pin pin, String kind, String name, String description, String category, String connector,
                           Recipe recipe, Integer viewIndex, List<Pin> dependencies, Endpoint endpoint) {
        ConnectionSettings connection() { return new ConnectionSettings(name, description, endpoint); }
    }
    public record Bundle(int formatVersion, Pin root, List<Resource> resources) {}
    public record Request(Bundle bundle, Map<String,String> names) {}
    public record Report(Pin root, int versions, List<UUID> conflicts, Map<String,UUID> imported) {}

    public Result<Bundle> export(Scope scope, UUID id, int version) {
        return service.check(scope, SAVE, READ, (tx,policy) -> {
            if (id == null || version < 1) return invalid("version");
            Pin pin = new Pin(id, version);
            var ns = new NamespaceId(scope.ns());
            return tx.load(ns,pin.ref()).then(root -> {
                var graph = new LinkedHashMap<Pin,Resource>();
                try {
                    collect(tx,ns,pin,root,graph,0);
                    return Result.ok(new Bundle(1,pin,List.copyOf(graph.values())));
                } catch (IllegalArgumentException bad) { return invalid("dependency"); }
            });
        });
    }

    private static void collect(Session tx, NamespaceId ns, Pin pin, StoredVersion stored,
                                Map<Pin,Resource> graph, int depth) {
        if (depth > 48 || graph.size() >= 256) throw new IllegalArgumentException();
        var version = Designs.describe(stored);
        var deps = stored.dependencies().stream().map(Pin::of).toList();
        for (var child : deps) {
            if (graph.containsKey(child)) continue;
            var result = tx.load(ns,child.ref());
            if (!result.isOk()) throw new IllegalArgumentException();
            collect(tx,ns,child,result.orElseThrow(),graph,depth + 1);
        }
        var index = stored.envelope().body().get("index");
        graph.put(pin,new Resource(pin,version.kind(),version.name(),version.description(),version.category(),
                version.connector(),version.recipe(),index == null ? null : index.intValue(),deps,
                version.endpoint()));
    }

    public Result<Report> inspect(Scope scope, Request request) { return process(scope,request,false); }
    public Result<Report> restore(Scope scope, Request request) { return process(scope,request,true); }

    private Result<Report> process(Scope scope, Request request, boolean commit) {
        return service.check(scope, commit ? PUBLISH : INSPECT, commit ? DESIGN : READ, (tx,policy) -> {
            try {
                var bundle = request.bundle();
                if (bundle.formatVersion() != 1 || bundle.resources().size() > 256) return invalid("bundle");
                var overrides = request.names() == null ? Map.<String,String>of() : request.names();
                var graph = new LinkedHashMap<Pin,Resource>();
                var names = new LinkedHashMap<UUID,String>();
                var kinds = new LinkedHashMap<UUID,DefinitionKind>();
                for (var r : bundle.resources()) {
                    r.pin().ref();
                    UUID id = r.pin().id();
                    var kind = DefinitionKind.valueOf(r.kind());
                    if (!validName(r.name()) || !validDescription(r.description()) || graph.put(r.pin(),r) != null
                            || !r.name().equals(names.computeIfAbsent(id,k -> r.name()))
                            || kind != kinds.computeIfAbsent(id,k -> kind)) return invalid("resource");
                }
                for (var entry : overrides.entrySet()) {
                    UUID id = UUID.fromString(entry.getKey());
                    if (!names.containsKey(id) || !validName(entry.getValue())) return invalid("names");
                    names.put(id,entry.getValue());
                }
                var ordered = new LinkedHashSet<Pin>();
                visit(bundle.root(),graph,ordered,new HashSet<>());
                if (ordered.size() != graph.size()) return invalid("unreachable");
                var ns = new NamespaceId(scope.ns());
                var conflicts = new LinkedHashSet<UUID>();
                var unique = new HashMap<String,UUID>();
                for (var id : names.keySet()) {
                    String name = names.get(id);
                    var previous = unique.put(kinds.get(id) + "/" + name.toLowerCase(Locale.ROOT),id);
                    if (previous != null) { conflicts.add(previous); conflicts.add(id); }
                    if (tx.find(ns,kinds.get(id),name).orElseThrow().isPresent()) conflicts.add(id);
                }
                if (!commit) return Result.ok(new Report(bundle.root(),ordered.size(),List.copyOf(conflicts),Map.of()));
                if (!conflicts.isEmpty()) return Result.conflict("bundle-name-conflict",null);
                var ids = new LinkedHashMap<UUID,UUID>();
                var imported = new LinkedHashMap<String,UUID>();
                for (var pin : ordered) {
                    var r = graph.get(pin);
                    boolean first = !ids.containsKey(pin.id());
                    ids.computeIfAbsent(pin.id(),k -> UUID.randomUUID());
                    imported.put(pin.id().toString(),ids.get(pin.id()));
                    var deps = r.dependencies().stream().map(d -> d.remap(ids).ref()).toList();
                    var body = JsonNodeFactory.instance.objectNode().put("description",r.description());
                    var kind = kinds.get(pin.id());
                    if (kind == PIPELINE) body.put("reader",deps.getFirst().toString());
                    else body.put("category",r.category());
                    if (kind == CONNECTION) body = r.connection().body();
                    else if (kind == VIEW) body.put("index",r.viewIndex());
                    else if (kind != PIPELINE) body.put("connector",r.connector());
                    if (r.recipe() != null) body.put("recipe",remap(r.recipe(),ids).json());
                    tx.importVersion(ns,pin.remap(ids).ref(),names.get(pin.id()),new Envelope(1,kind,body),
                            deps,service.actor().id(),first);
                }
                return Result.ok(new Report(bundle.root().remap(ids),ordered.size(),List.of(),imported));
            } catch (IllegalArgumentException | NullPointerException | IndexOutOfBoundsException | NoSuchElementException bad) {
                return invalid("bundle");
            }
        });
    }

    private static void require(boolean valid) { if (!valid) throw new IllegalArgumentException(); }

    private static void visit(Pin pin, Map<Pin,Resource> graph, Set<Pin> done, Set<Pin> path) {
        if (done.contains(pin)) return;
        var r = graph.get(pin);
        require(r != null && path.add(pin) && path.size() <= 48 && r.dependencies().size() <= 57);
        for (var dep : r.dependencies()) visit(dep,graph,done,path);
        var deps = r.dependencies();
        var recipe = r.recipe();
        var kind = DefinitionKind.valueOf(r.kind());
        require(kind == CONNECTION || r.endpoint() == null);
        switch (kind) {
            case CONNECTION -> require(deps.isEmpty() && recipe == null && r.viewIndex() == null
                    && Connections.CATEGORY.equals(r.category()) && Connections.validate(r.connection()).isOk()
                    && r.endpoint().connector().equals(r.connector()));
            case READER_PROVIDER, WRITER_PROVIDER -> require(deps.isEmpty() && recipe == null && r.viewIndex() == null
                    && Connector.FORMATS.contains(r.connector()) && validName(r.category()) && !r.category().contains(".")
                    && !(r.kind().equals("WRITER_PROVIDER") && r.connector().equals("HTTP_JSON")));
            case VIEW -> {
                require(deps.size() == 1 && graph.get(deps.getFirst()).kind().equals("PIPELINE")
                        && recipe != null && recipe.equals(graph.get(deps.getFirst()).recipe())
                        && "Views".equals(r.category()) && r.connector().isEmpty());
                var query = recipe.stages().get(r.viewIndex());
                require(query.kind() == Recipe.StageKind.SQL && query.viewId() == null && query.name().equals(r.description()));
            }
            case PIPELINE -> {
                require(!deps.isEmpty() && r.viewIndex() == null && r.category().isEmpty() && r.connector().isEmpty());
                var first = deps.getFirst();
                var design = new Design(r.name(), r.description(), first.id(), first.version(), recipe);
                require(Plans.pins(design).stream().map(Pin::of).toList().equals(deps));
                for (int i = 0; i < (recipe == null ? 1 : recipe.bindings().size()); i++) {
                    var provider = graph.get(deps.get(i));
                    require(provider.kind().equals("READER_PROVIDER") && provider.connector().equals(recipe == null
                            ? "CSV" : recipe.bindings().get(i).connector().format()));
                }
                if (recipe != null) {
                    var endpoints = new HashMap<Recipe.ConnectionPin,Endpoint>();
                    for (var pinned : recipe.connections()) endpoints.put(pinned,graph.get(new Pin(pinned.id(),pinned.version())).endpoint());
                    require(Connections.check(recipe,endpoints).isOk());
                    require(Plans.inspect(recipe).isOk());
                    for (var stage : recipe.stages()) if (stage.viewId() != null) {
                        var view = graph.get(new Pin(stage.viewId(),stage.viewVersion()));
                        require(view.kind().equals("VIEW") && Plans.matches(recipe,stage,view.recipe(),view.viewIndex()));
                    }
                }
            }
            default -> throw new IllegalArgumentException();
        }
        path.remove(pin);
        done.add(pin);
    }

    private static Recipe.ConnectionPin remap(Recipe.ConnectionPin pin, Map<UUID,UUID> ids) {
        return pin == null ? null : new Recipe.ConnectionPin(ids.get(pin.id()),pin.version(),pin.resource(),pin.query());
    }

    private static Recipe remap(Recipe recipe, Map<UUID,UUID> ids) {
        return new Recipe(recipe.engine(),recipe.bindings().stream().map(b ->
                new Recipe.Binding(b.alias(),ids.get(b.providerId()),b.version(),b.fields(),b.source(),
                        remap(b.connection(),ids),b.displayName())).toList(),
                recipe.stages().stream().map(s -> s.viewId() == null ? s : s.pinned(ids.get(s.viewId()))).toList(),
                recipe.output(),remap(recipe.outputConnection(),ids));
    }
}
