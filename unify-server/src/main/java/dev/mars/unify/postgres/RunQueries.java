package dev.mars.unify.postgres;

import dev.mars.jtable.definitions.DraftSubject;
import dev.mars.jtable.host.Configuration.*;
import dev.mars.jtable.host.HostContext;
import dev.mars.jtable.host.RunStore;
import dev.mars.jtable.host.Runs.*;

import java.sql.*;
import java.util.*;

abstract class RunQueries extends Versions implements RunStore {
    RunQueries(Connection connection) { super(connection); }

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
                r.getString("output_name"));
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
                    submitted_at,started_at,ended_at)
                select gen_random_uuid(),?,?,'PREVIEW',?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,t.started,t.started,t.finished
                from (select now() - ? * interval '1 millisecond' started, now() finished) t returning *
                """, RunQueries::map, scope.org(), scope.ns(), actor, draft.design().readerId(), draft.design().readerVersion(),
                draft.revision(), key.isNew() ? null : key.pipeline().value(), key.isNew() ? null : draft.baseVersion(),
                result.status(), result.read(), result.written(), result.rejected(), result.issue(), result.engineVersion(),
                engine(draft.design().recipe()), output(draft.design().recipe()).format(), result.skipped(), elapsedMillis);
    }

    @Override public Run submitted(UUID ns, String actor, UUID key) {
        return first("select * from run_record where ns=? and actor=? and submission=?", RunQueries::map, ns, actor, key);
    }

    @Override public Run enqueue(Scope scope, Actor actor, UUID key, Version version) {
        return first("""
                insert into run_record(id,org,ns,mode,actor,actor_groups,submission,pipeline_id,pipeline_version,
                                       reader_id,reader_version,engine,output_format,replaces,output_name,status)
                values(gen_random_uuid(),?,?,'EXECUTION',?,?,?,?,?,?,?,?,?,?,?,'QUEUED') returning *
                """, RunQueries::map, scope.org(), scope.ns(), actor.id(), actor.groups(), key,
                version.id(), version.version(), version.readerId(), version.readerVersion(), engine(version.recipe()),
                output(version.recipe()).format(), Boolean.TRUE.equals(output(version.recipe()).replace()),
                version.recipe() == null || version.recipe().outputConnection() == null ? null
                        : version.recipe().outputConnection().resource());
    }

    @Override public Run run(UUID ns, UUID id) {
        return first("select * from run_record where ns=? and id=?", RunQueries::map, ns, id);
    }

    @Override public List<Run> history(UUID ns, int limit, UUID before) {
        String query = "select * from run_record where ns=? ";
        if (before != null) query += "and (submitted_at,id)<(select submitted_at,id from run_record where ns=? and id=?) ";
        return query(query + "order by submitted_at desc,id desc limit ?", RunQueries::map,
                before == null ? new Object[]{ns, limit} : new Object[]{ns, ns, before, limit});
    }

    @Override public Run cancel(UUID ns, UUID id) {
        return first("""
                update run_record set cancel_requested=true,
                    status=case when status='QUEUED' then 'CANCELLED' else status end,
                    ended_at=case when status='QUEUED' then clock_timestamp() else ended_at end,
                    actor_groups=case when status='QUEUED' then '{}' else actor_groups end
                where ns=? and id=? and mode='EXECUTION' and status in ('QUEUED','RUNNING','CANCELLED')
                      and not publishing returning *
                """, RunQueries::map, ns, id);
    }

    @Override public Claim claim() {
        return first("""
                update run_record set status='RUNNING', started_at=clock_timestamp(),claim=gen_random_uuid(),
                    lease_until=clock_timestamp()+interval '15 seconds'
                where id=(select id from run_record where status='QUEUED'
                         order by submitted_at,id limit 1 for update skip locked)
                returning *
                """, r -> new Claim(new Scope(r.getObject("org", UUID.class), r.getObject("ns", UUID.class), null),
                new Actor(new HostContext.Principal(r.getString("actor"), null),
                        Set.of((String[]) r.getArray("actor_groups").getArray())),
                map(r), r.getObject("claim", UUID.class)));
    }

    @Override public boolean heartbeat(Claim job, int read, int written, boolean publish, String phase) {
        return update("""
                update run_record set records_read=?,records_written=?,publishing=?,phase=?,
                    lease_until=clock_timestamp()+interval '15 seconds'
                where id=? and claim=? and status='RUNNING' and lease_until>clock_timestamp()
                    and not cancel_requested and not publishing
                """, read, written, publish, phase, job.run().id(), job.token()) == 1;
    }

    @Override public boolean finish(Claim job, Metrics result) {
        return update("""
                update run_record set status=?,destination=?,records_read=?,records_written=?,rejected=?,
                    issue=?,engine_version=?,skipped=?,phase=null,ended_at=clock_timestamp(),claim=null,lease_until=null,actor_groups='{}'
                where id=? and claim=? and status='RUNNING' and lease_until>clock_timestamp()
                """, result.status(), result.destination(), result.read(), result.written(), result.rejected(),
                result.issue(), result.engineVersion(), result.skipped(), job.run().id(), job.token()) == 1;
    }

    @Override public void reap() {
        update("""
                update run_record set status='ABANDONED',ended_at=clock_timestamp(),claim=null,
                    lease_until=null,actor_groups='{}',issue='worker-lease-expired',
                    destination=case when publishing then 'UNKNOWN' else 'NOT_STARTED' end
                where status='RUNNING' and lease_until<=clock_timestamp()
                """);
    }
}
