package dev.mars.unify.postgres;

import dev.mars.jtable.definitions.*;
import dev.mars.jtable.host.Configuration.Entry;
import dev.mars.jtable.host.Configuration.Page;
import dev.mars.jtable.host.Configuration.LastRun;
import dev.mars.jtable.host.Configuration.PipelineSummary;
import dev.mars.jtable.pipeline.execution.Recipe;
import dev.mars.jtable.host.Connections;

import java.sql.*;
import java.util.*;

abstract class Versions extends Sql implements DefinitionStore {
    Versions(Connection connection) { super(connection); }

    public Page list(UUID ns, boolean catalogue, String search, String kind, String category, Set<String> connectors,
                     CatalogueQuery.Cursor after, int limit) {
        // Immediately after import the planner can estimate one row for the new namespace.
        // Keep each latest-version lookup tied to the full primary key, even before ANALYZE.
        String tables = """
                from definition d cross join lateral (
                    select envelope from definition_version
                    where (ns,definition_id,version)=(d.ns,d.id,d.latest) limit 1
                ) v
                """;
        String filter = """
                where d.ns=? and d.retired_at is null
                  and (not ? or d.kind in ('READER_PROVIDER','WRITER_PROVIDER','VIEW'))
                  and (?='' or d.kind=?)
                  and (?='' or v.envelope->'body'->>'category'=?)
                  and strpos(lower(concat_ws(' ',d.name,d.id::text,v.envelope->'body'->>'description')),lower(?))>0
                """;
        var args = new ArrayList<Object>(List.of(ns, catalogue, kind, kind, category, category, search));
        if (!connectors.isEmpty()) {
            filter += " and v.envelope->'body'->>'connector' = any(?) ";
            args.add(connectors);
        }
        // Count the same visible version set before applying the page cursor.
        var counts = new LinkedHashMap<String,Long>();
        long total;
        if (catalogue) {
            query("select coalesce(nullif(v.envelope->'body'->>'category',''),'Other'), count(*) " +
                    tables + filter + " group by 1 order by 1", r -> Map.entry(r.getString(1), r.getLong(2)),
                    args.toArray()).forEach(row -> counts.put(row.getKey(),row.getValue()));
            total = counts.values().stream().mapToLong(Long::longValue).sum();
        } else {
            total = first("select count(*) " + tables + filter, r -> r.getLong(1), args.toArray());
        }
        if (after != null) {
            filter += " and (lower(d.name),d.id)>(lower(?),?) ";
            args.add(after.name());
            args.add(after.id().value());
        }
        args.add(limit + 1);
        var entries = query("""
                select d.id,d.name,d.kind,v.envelope->'body'->>'description',v.envelope->'body'->>'category',
                       v.envelope->'body'->>'connector',d.latest,d.revision,
                       case when d.kind='CONNECTION' then v.envelope end,
                       case when d.kind='PIPELINE' then v.envelope->'body'->>'recipe' end,
                       latest.id,latest.mode,latest.status,latest.pipeline_version,latest.submitted_at
                """ + tables + """
                left join lateral (
                    select id,mode,status,pipeline_version,submitted_at from run_record
                    where d.kind='PIPELINE' and ns=d.ns and pipeline_id=d.id
                    order by submitted_at desc,id desc limit 1
                ) latest on true
                """ + filter + " order by lower(d.name),d.id limit ?", r -> new Entry(
                r.getObject(1, UUID.class), r.getString(2), r.getString(3), r.getString(4),
                r.getString(5), r.getString(6), r.getInt(7), r.getLong(8), r.getString(9) == null ? null
                        : Connections.endpoint(Envelope.parse(r.getString(9)).body()),
                "PIPELINE".equals(r.getString(3)) ? pipeline(r) : null), args.toArray());
        String next = null;
        if (entries.size() > limit) {
            entries.removeLast();
            var last = entries.getLast();
            next = new CatalogueQuery.Cursor(last.name(), new DefinitionId(last.id())).encode();
        }
        return new Page(List.copyOf(entries), total, next, Collections.unmodifiableMap(counts));
    }

    private static PipelineSummary pipeline(ResultSet r) throws SQLException {
        var recipe = Recipe.parse(r.getString(10));
        var id = r.getObject(11, UUID.class);
        var last = id == null ? null : new LastRun(id, r.getString(12), r.getString(13), r.getInt(14),
                r.getTimestamp(15).toInstant().toString());
        if (recipe == null) return new PipelineSummary(List.of("Source"), 2, "CSV", "sqlite", last);
        var inputs = recipe.bindings().stream().map(b -> b.displayName() == null ? b.alias() : b.displayName()).toList();
        return new PipelineSummary(inputs, recipe.stages().size() + 1, recipe.destination().format(), recipe.engine(), last);
    }

    private static DefinitionSummary summary(ResultSet r) throws SQLException {
        var retired = r.getTimestamp("retired_at");
        return new DefinitionSummary(new DefinitionId(r.getObject("id", UUID.class)),
                new NamespaceId(r.getObject("ns", UUID.class)), DefinitionKind.valueOf(r.getString("kind")),
                r.getString("name"), r.getInt("latest"), r.getLong("revision"),
                retired == null ? null : retired.toInstant());
    }

    public List<dev.mars.jtable.host.Designs.Revision> revisions(UUID ns, UUID id, int before) {
        return query("""
                select version,note,created_by,created_at from definition_version
                where ns=? and definition_id=? and version<? order by version desc limit 25
                """, r -> new dev.mars.jtable.host.Designs.Revision(r.getInt(1),r.getString(2),r.getString(3),
                r.getTimestamp(4).toInstant().toString()),ns,id,before);
    }

    public DefinitionSummary summary(UUID ns, UUID id) {
        return first("select * from definition where ns=? and id=?", Versions::summary, ns, id);
    }

    @Override public Result<Optional<DefinitionSummary>> find(NamespaceId ns, DefinitionKind kind, String name) {
        return Result.ok(Optional.ofNullable(first(
                "select * from definition where ns=? and kind=? and lower(name)=lower(?)",
                Versions::summary, ns.value(), kind.name(), name)));
    }

    @Override public Result<StoredVersion> create(NamespaceId ns, String name, Envelope envelope,
                                                  List<VersionRef> dependencies, String note, String principal) {
        var taken = find(ns, envelope.kind(), name).orElseThrow();
        if (taken.isPresent()) return Result.conflict("duplicate-name", taken.get().latestVersion());
        var id = DefinitionId.random();
        update("insert into definition(id,ns,kind,name) values(?,?,?,?)", id.value(), ns.value(), envelope.kind().name(), name);
        return insert(ns, new VersionRef(id, 1), envelope, dependencies, note, principal);
    }

    @Override public Result<StoredVersion> revise(NamespaceId ns, DefinitionId id, int base, Envelope envelope,
                                                  List<VersionRef> pins, String note, String principal) {
        var current = summary(ns.value(), id.value());
        if (current == null || current.retired()) return missing();
        if (current.latestVersion() != base) return Result.conflict("newer-version", current.latestVersion());
        if (current.kind() != envelope.kind()) return Result.invalid("kind", "kind", "Definition kind changed");
        // FR035 assigns a version to each explicit publication, even for unchanged SQL.
        if (current.kind() != DefinitionKind.VIEW) {
            var previous = load(ns, new VersionRef(id, base)).orElseThrow();
            if (previous.sha256().equals(envelope.contentSha256()) && previous.dependencies().equals(pins))
                return Result.ok(previous);
        }
        if (update("update definition set latest=latest+1,revision=revision+1 where ns=? and id=? and latest=?",
                ns.value(), id.value(), base) != 1) return Result.conflict("newer-version", null);
        return insert(ns, new VersionRef(id, base + 1), envelope, pins, note, principal);
    }

    public void importVersion(NamespaceId ns, VersionRef version, String name, Envelope content,
                              List<VersionRef> dependencies, String actor, boolean first) {
        if (first) {
            update("insert into definition(id,ns,kind,name,latest) values(?,?,?,?,?)", version.definition().value(),
                    ns.value(), content.kind().name(), name, version.version());
        } else {
            update("update definition set latest=greatest(latest,?) where id=? and ns=?",
                    version.version(), version.definition().value(), ns.value());
        }
        insert(ns, version, content, dependencies, "", actor).orElseThrow();
    }

    private Result<StoredVersion> insert(NamespaceId ns, VersionRef ref, Envelope envelope,
                                          List<VersionRef> pins, String note, String principal) {
        update("""
                insert into definition_version(ns,definition_id,version,envelope,sha256,note,created_by)
                values(?,?,?,?::jsonb,?,?,?)
                """, ns.value(), ref.definition().value(), ref.version(), envelope.toJson().toString(),
                envelope.contentSha256(), note, principal);
        for (int i = 0; i < pins.size(); i++) {
            var pin = pins.get(i);
            update("insert into dependency_pin values(?,?,?,?,?,?)", ns.value(), ref.definition().value(),
                    ref.version(), i, pin.definition().value(), pin.version());
        }
        return load(ns, ref);
    }

    @Override public Result<StoredVersion> load(NamespaceId ns, VersionRef ref) {
        var pins = query("""
                select target_id,target_version from dependency_pin
                where ns=? and owner_id=? and owner_version=? order by position
                """, r -> new VersionRef(new DefinitionId(r.getObject(1, UUID.class)), r.getInt(2)),
                ns.value(), ref.definition().value(), ref.version());
        var result = first("""
                select d.name,v.* from definition_version v join definition d on d.id=v.definition_id and d.ns=v.ns
                where v.ns=? and v.definition_id=? and v.version=?
                """, r -> new StoredVersion(ref, ns, r.getString("name"), Envelope.parse(r.getString("envelope")),
                r.getString("sha256"), pins, r.getString("note"), r.getTimestamp("created_at").toInstant(),
                r.getString("created_by")), ns.value(), ref.definition().value(), ref.version());
        return result == null ? missing() : Result.ok(result);
    }

    @Override public Result<DefinitionSummary> retire(NamespaceId ns, DefinitionId id, long revision) {
        var item = summary(ns.value(), id.value());
        if (item == null) return missing();
        if (item.revision() != revision) return Result.conflict("stale-revision", item.revision());
        if (!item.retired()) update("""
                update definition set retired_at=current_timestamp,revision=revision+1 where ns=? and id=?
                """, ns.value(), id.value());
        return Result.ok(summary(ns.value(), id.value()));
    }

    private static <T> Result<T> missing() {
        return Result.invalid("not-found", "id", "Definition not found");
    }
}
