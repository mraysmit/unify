package dev.mars.unify.postgres;

import dev.mars.jtable.definitions.DraftSubject;
import dev.mars.jtable.host.Configuration.*;
import dev.mars.jtable.host.ConfigurationStore.Session;

import java.sql.*;
import java.util.*;

final class PgSession extends RunQueries implements Session {
    PgSession(Connection connection, PendingInputs inputs) { super(connection, inputs); }

    @Override public List<Context> contexts(Actor actor) {
        return query("""
                select o.id,o.name,o.description,o.revision,n.id,n.name,n.description,n.revision,
                       w.id,w.name,w.description,w.revision,coalesce(p.layout,'cards'),coalesce(p.revision,0),
                       exists(select 1 from role_grant a where a.org=o.id and a.ns is null
                              and a.role_name='ADMINISTRATOR' and a.group_name=any(?))
                from organisation o join namespace n on o.id=n.org join workspace w on o.id=w.org
                left join workspace_preference p on p.ws=w.id and p.ns=n.id and p.principal=?
                where exists(select 1 from role_grant g where g.org=o.id and (g.ns is null or g.ns=n.id)
                             and g.group_name=any(?))
                order by p.changed_at desc nulls last,lower(o.name),lower(w.name),n.name<>'default',lower(n.name)
                """, r -> new Context(structure(r, Kind.ORGANISATION, 1), structure(r, Kind.NAMESPACE, 5),
                structure(r, Kind.WORKSPACE, 9), r.getString(13), r.getLong(14), r.getBoolean(15)),
                actor.groups(), actor.id(), actor.groups());
    }

    private static Structure structure(ResultSet r, Kind kind, int offset) throws SQLException {
        return new Structure(kind, r.getObject(offset, UUID.class), r.getObject(1, UUID.class),
                r.getString(offset + 1), r.getString(offset + 2), r.getLong(offset + 3));
    }

    @Override public Set<Role> roles(Actor actor, UUID org, UUID ns) {
        return Set.copyOf(query("""
                select role_name from role_grant where org=? and (ns is null or ns=?) and group_name=any(?)
                """, r -> Role.valueOf(r.getString(1)), org, ns, actor.groups()));
    }

    @Override public boolean owns(UUID org, UUID ns, UUID ws) {
        return (ns == null || exists("select 1 from namespace where org=? and id=?", org, ns))
                && (ws == null || exists("select 1 from workspace where org=? and id=?", org, ws));
    }

    private static Grant grant(ResultSet r) throws SQLException {
        return new Grant(r.getObject("id", UUID.class), r.getObject("org", UUID.class),
                r.getObject("ns", UUID.class), r.getString("group_name"), Role.valueOf(r.getString("role_name")));
    }

    @Override public List<Grant> grants(UUID org, UUID ns) {
        return query("select * from role_grant where org=? and ns is not distinct from ? order by group_name,role_name",
                PgSession::grant, org, ns);
    }

    @Override public Grant grant(UUID org, UUID ns, String group, Role role) {
        return first("insert into role_grant(org,ns,group_name,role_name) values(?,?,?,?) returning *",
                PgSession::grant, org, ns, group, role.name());
    }

    @Override public void revoke(UUID id) { update("delete from role_grant where id=?", id); }

    private static String table(Kind kind) { return kind.name().toLowerCase(Locale.ROOT); }

    @Override public Structure structure(UUID org, Kind kind, UUID id) {
        String owner = kind == Kind.ORGANISATION ? "id" : "org";
        return first("select " + owner + ",id,name,description,revision from " + table(kind)
                + " where " + owner + "=? and id=?", r -> structure(r, kind, 2), org, id);
    }

    @Override public Structure createStructure(UUID org, Kind kind, UUID id, String name, String description) {
        if (kind == Kind.ORGANISATION) update("insert into organisation(id,name,description) values(?,?,?)", id, name, description);
        else update("insert into " + table(kind) + "(org,id,name,description) values(?,?,?,?)", org, id, name, description);
        return structure(org, kind, id);
    }

    @Override public Structure rename(Structure item, String name, String description) {
        update("update " + table(item.kind()) + " set name=?,description=?,revision=revision+1 where id=?",
                name, description, item.id());
        return structure(item.org(), item.kind(), item.id());
    }

    @Override public boolean removable(Structure item) {
        UUID id = item.id();
        return switch (item.kind()) {
            case ORGANISATION -> exists("select 1 from organisation where id<>?", id)
                    && !exists("select 1 from definition d join namespace n on n.id=d.ns where n.org=?", id)
                    && !exists("select 1 from draft where org=?", id);
            case NAMESPACE -> !exists("select 1 from definition where ns=?", id)
                    && !exists("select 1 from draft where ns=?", id);
            case WORKSPACE -> exists("select 1 from workspace where org=? and id<>?", item.org(), id)
                    && !exists("select 1 from draft where ws=? and dirty", id);
        };
    }

    @Override public void remove(Structure item) {
        if (item.kind() == Kind.WORKSPACE) update("delete from draft where ws=?", item.id());
        if (item.kind() == Kind.NAMESPACE) {
            // The cascade drops this namespace's preferences. Keep each session's place in
            // the recency order without copying the removed layout over the default layout.
            update("""
                    insert into workspace_preference(principal,org,ns,ws,layout,changed_at)
                    select p.principal,p.org,n.id,p.ws,'cards',p.changed_at
                    from workspace_preference p join namespace n on n.org=p.org and n.name='default'
                    where p.ns=? and not exists (
                        select 1 from workspace_preference newer where newer.principal=p.principal
                        and newer.ws=p.ws and newer.changed_at>p.changed_at)
                    on conflict(principal,ws,ns) do update set changed_at=excluded.changed_at
                    where workspace_preference.changed_at<excluded.changed_at
                    """, item.id());
        }
        update("delete from " + table(item.kind()) + " where id=?", item.id());
    }

    private static Draft draft(ResultSet r) throws SQLException {
        return new Draft(r.getString("subject"), new Design(r.getString("name"), r.getString("description"),
                r.getObject("reader_id", UUID.class), r.getObject("reader_version", Integer.class),
                dev.mars.jtable.pipeline.execution.Recipe.parse(r.getString("recipe"))),
                r.getInt("base_version"), r.getLong("revision"), r.getBoolean("dirty"));
    }

    @Override public List<Draft> drafts(Scope scope) {
        return query("select * from draft where org=? and ns=? and ws=? order by updated_at desc,subject",
                PgSession::draft, scope.org(), scope.ns(), scope.ws());
    }

    @Override public Draft draft(Scope scope, String subject) {
        return first("select * from draft where org=? and ns=? and ws=? and subject=?", PgSession::draft,
                scope.org(), scope.ns(), scope.ws(), subject);
    }

    @Override public Draft put(Scope scope, Draft draft, String actor) {
        var subject = DraftSubject.parse(draft.subject());
        var design = draft.design();
        return first("""
                insert into draft(org,ns,ws,subject,base_id,base_version,name,description,reader_id,reader_version,
                                  dirty,updated_by,recipe,revision)
                values(?,?,?,?,?,?,?,?,?,?,?,?,?::jsonb,nextval('draft_revision'))
                on conflict(ws,ns,subject) do update set name=excluded.name,description=excluded.description,
                    reader_id=excluded.reader_id,reader_version=excluded.reader_version,base_version=excluded.base_version,
                    recipe=excluded.recipe,dirty=excluded.dirty,updated_by=excluded.updated_by,updated_at=current_timestamp,revision=excluded.revision
                returning *
                """, PgSession::draft, scope.org(), scope.ns(), scope.ws(), draft.subject(),
                subject.isNew() ? null : subject.pipeline().value(), subject.isNew() ? null : draft.baseVersion(),
                design.name(), design.description(), design.readerId(), design.readerVersion(), draft.dirty(), actor,
                design.recipe() == null ? null : design.recipe().json());
    }

    @Override public void discard(Scope scope, String subject) {
        update("delete from draft where org=? and ns=? and ws=? and subject=?",
                scope.org(), scope.ns(), scope.ws(), subject);
    }

    @Override public Preference preference(Scope scope, String actor) {
        var value = first("select layout,revision from workspace_preference where principal=? and ws=? and ns=?",
                r -> new Preference(r.getString(1), r.getLong(2)), actor, scope.ws(), scope.ns());
        return value == null ? new Preference("cards", 0) : value;
    }

    @Override public Preference prefer(Scope scope, String actor, String layout) {
        return first("""
                insert into workspace_preference(principal,org,ns,ws,layout) values(?,?,?,?,?)
                on conflict(principal,ws,ns) do update set layout=excluded.layout,
                    revision=workspace_preference.revision+1,changed_at=clock_timestamp() returning layout,revision
                """, r -> new Preference(r.getString(1), r.getLong(2)), actor, scope.org(), scope.ns(), scope.ws(), layout);
    }
}
