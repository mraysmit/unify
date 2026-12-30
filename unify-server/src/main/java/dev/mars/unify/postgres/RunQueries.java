package dev.mars.unify.postgres;

import dev.mars.jtable.definitions.DraftSubject;
import dev.mars.jtable.host.Configuration.*;
import dev.mars.jtable.host.HostContext;
import dev.mars.jtable.host.RunParameter;
import dev.mars.jtable.host.RunStore;
import dev.mars.jtable.host.Runs.*;
import dev.mars.jtable.pipeline.execution.Diagnostics.JoinCounts;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;

import java.sql.*;
import java.util.*;

abstract class RunQueries extends Versions implements RunStore {
    private final PendingInputs inputs;
    private final Set<UUID> reserved = new HashSet<>();
    private final Set<UUID> releaseOnCommit = new HashSet<>();

    RunQueries(Connection connection, PendingInputs inputs) {
        super(connection);
        this.inputs = inputs;
    }

    void completed(boolean committed) {
        if (committed) {
            reserved.forEach(inputs::committed);
            releaseOnCommit.forEach(inputs::discard);
        } else {
            reserved.forEach(inputs::discard);
        }
    }

    private static String instant(ResultSet r, String field) throws SQLException {
        var time = r.getTimestamp(field);
        return time == null ? null : time.toInstant().toString();
    }

    private static Run map(ResultSet r) throws SQLException {
        return new Run(r.getObject("id", UUID.class), r.getString("mode"),
                r.getObject("pipeline_id", UUID.class), r.getObject("pipeline_version", Integer.class),
                r.getObject("reader_id", UUID.class), r.getInt("reader_version"), r.getObject("draft_revision", Long.class),
                r.getString("actor"), r.getString("status"), r.getBoolean("cancel_requested"), r.getString("destination"),
                r.getString("engine"), r.getString("engine_version"), r.getInt("records_read"), r.getInt("records_written"),
                r.getInt("rejected"), r.getString("issue"), instant(r, "submitted_at"), instant(r, "started_at"),
                instant(r, "ended_at"),r.getInt("skipped"),r.getString("output_format"),r.getBoolean("replaces"),r.getString("phase"),
                r.getString("output_name"), r.getString("pipeline_name"), r.getObject("repeat_of", UUID.class),
                JSON.readValue(r.getString("stage_rows"), new TypeReference<Map<String,Long>>() {}),
                List.of(JSON.readValue(r.getString("join_counts"), JoinCounts[].class)));
    }

    private static String engine(dev.mars.jtable.pipeline.execution.Recipe recipe) {
        return recipe != null && recipe.engine().equals("duckdb") ? "DuckDB" : "SQLite";
    }

    private static dev.mars.jtable.io.common.stream.Connector output(dev.mars.jtable.pipeline.execution.Recipe recipe) {
        return recipe == null ? dev.mars.jtable.io.common.stream.Connector.CSV : recipe.destination();
    }

    @Override public Run recordPreview(Scope scope, String actor, Draft draft, long elapsedMillis, Metrics result) {
        var key = DraftSubject.parse(draft.subject());
        return first("""
                insert into run_record(id,org,ns,mode,actor,reader_id,reader_version,draft_revision,
                    pipeline_id,pipeline_version,status,records_read,records_written,rejected,issue,engine_version,engine,output_format,skipped,
                    pipeline_name,stage_rows,join_counts,submitted_at,started_at,ended_at)
                select gen_random_uuid(),?,?,'PREVIEW',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?::jsonb,?::jsonb,t.started,t.started,t.finished
                from (select now() - ? * interval '1 millisecond' started, now() finished) t returning *
                """, RunQueries::map, scope.org(), scope.ns(), actor, draft.design().readerId(), draft.design().readerVersion(),
                draft.revision(), key.isNew() ? null : key.pipeline().value(), key.isNew() ? null : draft.baseVersion(),
                result.status(), result.read(), result.written(), result.rejected(), result.issue(), result.engineVersion(),
                engine(draft.design().recipe()), output(draft.design().recipe()).format(), result.skipped(), draft.design().name(),
                JSON.writeValueAsString(result.stageRows()), JSON.writeValueAsString(result.joins()), elapsedMillis);
    }

    private static final ObjectMapper JSON = new ObjectMapper();

    @Override public Submission submitted(UUID ns, String actor, UUID key, List<RunParameter> parameters) {
        // Compare locally even for conflicts. A retry may contain sensitive values for a different version.
        return first("select * from run_record where ns=? and actor=? and submission=?", r -> {
            var saved = r.getBytes("parameter_digest");
            var actual = inputs.verifier(key, JSON.writeValueAsBytes(parameters), saved.length == 33);
            return new Submission(map(r), java.security.MessageDigest.isEqual(saved, actual));
        }, ns, actor, key);
    }

    @Override public Run enqueue(Scope scope, Actor actor, UUID key, Version version, List<RunParameter> parameters, UUID repeatOf) {
        var id = UUID.randomUUID();
        boolean sensitive = version.recipe() != null && version.recipe().requiresSensitiveInputs();
        if (sensitive) {
            if (!inputs.reserve(id, parameters)) return null;
            reserved.add(id);
        }
        var body = sensitive ? inputs.owner : JSON.writeValueAsString(parameters);
        var verifier = inputs.verifier(key, JSON.writeValueAsBytes(parameters), sensitive);
        return first("""
                insert into run_record(id,org,ns,mode,actor,actor_groups,submission,pipeline_id,pipeline_version,
                                       reader_id,reader_version,engine,output_format,replaces,output_name,status,queued_parameters,parameter_digest,pipeline_name,repeat_of,lease_until)
                values(?,?,?,'EXECUTION',?,?,?,?,?,?,?,?,?,?,?,'QUEUED',?,?,?,?,
                       case when ? then clock_timestamp()+interval '15 seconds' end) returning *
                """, RunQueries::map, id, scope.org(), scope.ns(), actor.id(), actor.groups(), key,
                version.id(), version.version(), version.readerId(), version.readerVersion(), engine(version.recipe()),
                output(version.recipe()).format(), Boolean.TRUE.equals(output(version.recipe()).replace()),
                version.recipe() == null || version.recipe().outputConnection() == null ? null
                        : version.recipe().outputConnection().resource(), body, verifier, version.name(), repeatOf, sensitive);
    }

    @Override public Run run(UUID ns, UUID id) {
        return first("select * from run_record where ns=? and id=?", RunQueries::map, ns, id);
    }

    @Override public List<Run> history(UUID ns, int limit, UUID before, Filter filter) {
        String query = "select * from run_record where ns=? ";
        List<Object> args = new ArrayList<>();
        args.add(ns);
        if (filter.pipelineId() != null) { query += "and pipeline_id=? "; args.add(filter.pipelineId()); }
        if (filter.status() != null) { query += "and status=? "; args.add(filter.status()); }
        if (filter.from() != null) { query += "and submitted_at>=? "; args.add(Timestamp.from(filter.from())); }
        if (filter.to() != null) { query += "and submitted_at<? "; args.add(Timestamp.from(filter.to())); }
        if (before != null) {
            query += "and (submitted_at,id)<(select submitted_at,id from run_record where ns=? and id=?) ";
            args.add(ns);
            args.add(before);
        }
        args.add(limit);
        return query(query + "order by submitted_at desc,id desc limit ?", RunQueries::map, args.toArray());
    }

    @Override public Run cancel(UUID ns, UUID id) {
        var run = first("""
                update run_record set cancel_requested=true, queued_parameters=null,
                    lease_until=case when status='QUEUED' then null else lease_until end,
                    status=case when status='QUEUED' then 'CANCELLED' else status end,
                    ended_at=case when status='QUEUED' then clock_timestamp() else ended_at end,
                    actor_groups=case when status='QUEUED' then '{}' else actor_groups end
                where ns=? and id=? and mode='EXECUTION' and status in ('QUEUED','RUNNING','CANCELLED')
                      and not publishing returning *
                """, RunQueries::map, ns, id);
        if (run != null) releaseOnCommit.add(id);
        return run;
    }

    @Override public Claim claim() {
        var job = first("""
                with job as (select id,queued_parameters from run_record where status='QUEUED'
                             and (queued_parameters is null or queued_parameters not like '@%'
                                  or (queued_parameters=? and lease_until>clock_timestamp()))
                             order by submitted_at,id limit 1 for update skip locked)
                update run_record r set status='RUNNING', started_at=clock_timestamp(),claim=gen_random_uuid(),
                    lease_until=clock_timestamp()+interval '15 seconds', queued_parameters=null
                from job where r.id=job.id
                returning r.*,job.queued_parameters as claimed_parameters
                """, r -> new Claim(new Scope(r.getObject("org", UUID.class), r.getObject("ns", UUID.class), null),
                new Actor(new HostContext.Principal(r.getString("actor"), null),
                        Set.of((String[]) r.getArray("actor_groups").getArray())),
                map(r), r.getObject("claim", UUID.class), parameters(r.getObject("id", UUID.class),
                        r.getString("claimed_parameters"))), inputs.owner);
        if (job == null || job.parameters() != null) return job;
        finish(job, new Metrics("FAILED", "NOT_STARTED", 0, 0, 0, null,
                "sensitive-parameters-unavailable", 0, Map.of(), List.of()));
        return null;
    }

    private List<RunParameter> parameters(UUID id, String body) {
        if (inputs.owner.equals(body)) {
            // The row lock excludes other claimants. A failed commit puts this job back in the queue.
            releaseOnCommit.add(id);
            return inputs.forClaim(id);
        }
        return body == null ? List.of() : List.of(JSON.readValue(body, RunParameter[].class));
    }

    // An UPDATE can evaluate its WHERE clause before waiting on an unchanged row.
    // Acquire the row first so the deadline is checked after any lock wait.
    private static final String LOCK_CLAIM = """
            with owned as materialized (
                select id,lease_until from run_record where id=? and claim=? and status='RUNNING' for update
            )
            """;

    @Override public boolean heartbeat(Claim job, int read, int written, boolean publish, String phase) {
        return update(LOCK_CLAIM + """
                update run_record set records_read=?,records_written=?,publishing=?,phase=?,
                    lease_until=clock_timestamp()+interval '15 seconds'
                where id=(select id from owned where lease_until>clock_timestamp())
                    and not cancel_requested and not publishing
                """, job.run().id(), job.token(), read, written, publish, phase) == 1;
    }

    @Override public boolean finish(Claim job, Metrics result) {
        return update(LOCK_CLAIM + """
                update run_record set status=?,destination=?,records_read=?,records_written=?,rejected=?,
                    issue=?,engine_version=?,skipped=?,stage_rows=?::jsonb,join_counts=?::jsonb,
                    phase=null,ended_at=clock_timestamp(),claim=null,lease_until=null,actor_groups='{}'
                where id=(select id from owned where lease_until>clock_timestamp())
                """, job.run().id(), job.token(), result.status(), result.destination(), result.read(), result.written(), result.rejected(),
                result.issue(), result.engineVersion(), result.skipped(), JSON.writeValueAsString(result.stageRows()),
                JSON.writeValueAsString(result.joins())) == 1;
    }

    @Override public void reap() {
        var pending = inputs.committedIds();
        if (!pending.isEmpty()) {
            var active = query("""
                    with pending as materialized (
                        select id,lease_until from run_record where status='QUEUED' and queued_parameters=?
                        order by id for update
                    )
                    update run_record set lease_until=clock_timestamp()+interval '15 seconds'
                    where id in (select id from pending where lease_until>clock_timestamp()) returning id
                    """, r -> r.getObject("id", UUID.class), inputs.owner);
            // Includes cancellations made through another instance. Ignore concurrent, uncommitted submissions.
            for (UUID id : pending) if (!active.contains(id)) releaseOnCommit.add(id);
        }
        update("""
                update run_record set status='FAILED',ended_at=clock_timestamp(),lease_until=null,
                    queued_parameters=null,actor_groups='{}',issue='sensitive-parameters-unavailable'
                where status='QUEUED' and queued_parameters like '@%' and lease_until<=clock_timestamp()
                """);
        update("""
                update run_record set status='ABANDONED',ended_at=clock_timestamp(),claim=null,
                    lease_until=null,actor_groups='{}',issue='worker-lease-expired',
                    destination=case when publishing then 'UNKNOWN' else 'NOT_STARTED' end
                where status='RUNNING' and lease_until<=clock_timestamp()
                """);
    }
}
