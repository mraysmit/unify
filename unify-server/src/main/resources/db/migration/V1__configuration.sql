do $$
begin
    if current_setting('server_version_num')::integer / 10000 <> 19 then
        raise exception 'Unify requires PostgreSQL 19';
    end if;
end $$;

create domain resource_name as varchar(100) check (length(btrim(value)) > 0);

create table organisation (
    id uuid primary key,
    name resource_name not null,
    description text not null default '',
    revision bigint not null default 1
);
create unique index organisation_name on organisation (lower(name));

create table namespace (
    id uuid primary key,
    org uuid not null references organisation on delete cascade,
    name resource_name not null,
    description text not null default '',
    revision bigint not null default 1,
    unique (org,id)
);
create unique index namespace_name on namespace (org,lower(name));

create table workspace (
    id uuid primary key,
    org uuid not null references organisation on delete cascade,
    name resource_name not null,
    description text not null default '',
    revision bigint not null default 1,
    unique (org,id)
);
create unique index workspace_name on workspace (org,lower(name));

create table role_grant (
    id uuid primary key default gen_random_uuid(),
    org uuid not null references organisation on delete cascade,
    ns uuid,
    group_name text not null check (btrim(group_name) <> ''),
    role_name text not null check (role_name in ('VIEWER','EDITOR','PUBLISHER','OPERATOR','ADMINISTRATOR')),
    foreign key (org,ns) references namespace (org,id) on delete cascade,
    unique nulls not distinct (org,ns,group_name,role_name)
);
create index grants_by_group on role_grant (group_name,org,ns);

create table grant_event (
    seq bigint generated always as identity primary key,
    org uuid not null,
    ns uuid,
    grant_id uuid not null,
    group_name text not null,
    role_name text not null,
    event text not null,
    actor text not null,
    changed_at timestamptz not null default current_timestamp
);

create function audit_grant() returns trigger language plpgsql as $$
declare
    entry role_grant;
begin
    entry := case when tg_op='DELETE' then old else new end;
    insert into grant_event(org,ns,grant_id,group_name,role_name,event,actor)
    values(entry.org,entry.ns,entry.id,entry.group_name,entry.role_name,tg_op,current_setting('unify.actor'));
    return null;
end $$;
create trigger audit_grant_change after insert or update or delete on role_grant
    for each row execute function audit_grant();

create table definition (
    id uuid primary key,
    ns uuid not null references namespace,
    kind text not null,
    name resource_name not null,
    latest integer not null default 1 check (latest>0),
    revision bigint not null default 1,
    retired_at timestamptz,
    unique (ns,id)
);
create unique index definition_name on definition (ns,kind,lower(name));
create index definition_listing on definition (ns,lower(name),id) where retired_at is null;

create table definition_version (
    ns uuid not null,
    definition_id uuid not null,
    version integer not null check (version>0),
    envelope jsonb not null,
    sha256 char(64) not null,
    note text,
    created_at timestamptz not null default current_timestamp,
    created_by text not null,
    primary key (ns,definition_id,version),
    foreign key (ns,definition_id) references definition(ns,id)
);
alter table definition add constraint latest_must_exist foreign key (ns,id,latest)
    references definition_version(ns,definition_id,version) deferrable initially deferred;

create table dependency_pin (
    ns uuid not null,
    owner_id uuid not null,
    owner_version integer not null,
    position integer not null,
    target_id uuid not null,
    target_version integer not null,
    primary key (ns,owner_id,owner_version,position),
    foreign key (ns,owner_id,owner_version) references definition_version,
    foreign key (ns,target_id,target_version) references definition_version
);
create function reject_rewrite() returns trigger language plpgsql as $$
begin
    raise exception 'Immutable record';
end $$;
create trigger protect_versions before update or delete on definition_version
    for each row execute function reject_rewrite();
create trigger protect_pins before update or delete on dependency_pin
    for each row execute function reject_rewrite();
create trigger protect_events before update or delete on grant_event
    for each row execute function reject_rewrite();

create table draft (
    org uuid not null,
    ns uuid not null,
    ws uuid not null,
    subject text not null,
    base_id uuid,
    base_version integer,
    revision bigint not null,
    name resource_name not null,
    description text not null,
    reader_id uuid,
    reader_version integer,
    dirty boolean not null,
    updated_by text not null,
    updated_at timestamptz not null default current_timestamp,
    primary key (ws,ns,subject),
    foreign key (org,ws) references workspace(org,id),
    foreign key (org,ns) references namespace(org,id),
    foreign key (ns,base_id,base_version) references definition_version,
    foreign key (ns,reader_id,reader_version) references definition_version,
    check ((base_id is null) = (base_version is null)),
    check ((reader_id is null) = (reader_version is null))
);
create sequence draft_revision;

create table workspace_preference (
    principal text not null,
    org uuid not null,
    ns uuid not null,
    ws uuid not null,
    layout text not null check (layout in ('cards','list')),
    revision bigint not null default 1,
    changed_at timestamptz not null default clock_timestamp(),
    primary key (principal,ws,ns),
    foreign key (org,ws) references workspace(org,id) on delete cascade,
    foreign key (org,ns) references namespace(org,id) on delete cascade
);
