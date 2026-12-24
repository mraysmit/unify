-- Refuse unsupported servers before creating application objects.
do $$
declare
    major_version integer := current_setting('server_version_num')::integer / 10000;
begin
    if major_version <> 18 then
        raise exception 'Unify requires PostgreSQL 18, found PostgreSQL %', major_version;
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
    recipe jsonb,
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

create table run_record (
    id uuid primary key,
    org uuid not null,
    ns uuid not null,
    mode text not null check (mode in ('PREVIEW','EXECUTION')),
    actor text not null,
    actor_groups text[] not null default '{}',
    submission uuid,
    pipeline_id uuid,
    pipeline_version integer,
    pipeline_name text,
    repeat_of uuid,
    stage_rows jsonb not null default '{}',
    join_counts jsonb not null default '[]',
    reader_id uuid not null,
    reader_version integer not null,
    draft_revision bigint,
    status text not null check (status in ('QUEUED','RUNNING','CANCELLED','FAILED','COMPLETED','ABANDONED')),
    destination text not null default 'NOT_STARTED'
        check (destination in ('NOT_STARTED','COMMITTED','UNKNOWN')),
    engine text not null default 'SQLite' constraint known_engine check (engine in ('SQLite','DuckDB')),
    engine_version text,
    records_read integer not null default 0,
    records_written integer not null default 0,
    rejected integer not null default 0,
    issue text,
    submitted_at timestamptz not null default clock_timestamp(),
    started_at timestamptz,
    ended_at timestamptz,
    cancel_requested boolean not null default false,
    publishing boolean not null default false,
    claim uuid,
    lease_until timestamptz,
    skipped integer not null default 0 check (skipped >= 0),
    output_format text not null default 'CSV',
    replaces boolean not null default false,
    phase text,
    -- A null output name keeps the run identifier or the default file name.
    output_name text,
    -- Claim or cancellation clears the values. The digest remains for retries.
    queued_parameters text,
    parameter_digest bytea not null default sha256(convert_to('[]', 'UTF8')),
    foreign key (org,ns) references namespace(org,id),
    foreign key (ns,pipeline_id,pipeline_version) references definition_version,
    foreign key (ns,reader_id,reader_version) references definition_version,
    unique (ns,actor,submission),
    check ((mode='PREVIEW' and submission is null and draft_revision is not null)
        or (mode='EXECUTION' and submission is not null and pipeline_id is not null and pipeline_version is not null))
);
create index run_history on run_record(ns,submitted_at desc,id desc);
create index run_pipeline_history on run_record(ns,pipeline_id,submitted_at desc,id desc);
create index run_queue on run_record(submitted_at,id) where status='QUEUED';
create index run_leases on run_record(lease_until) where status='RUNNING';

-- Retention is opt-in per namespace and mode. Unconfigured history stays intact.
create table run_retention (
    ns uuid not null references namespace on delete cascade,
    mode text not null check (mode in ('PREVIEW','EXECUTION')),
    keep_count integer check (keep_count > 0),
    max_age interval check (max_age > interval '0'),
    primary key (ns,mode),
    check (num_nonnulls(keep_count,max_age) = 1)
);
create index run_completed on run_record(ns,mode,ended_at desc,id desc) where ended_at is not null;

-- The host may also call this between writes. Active jobs and published files are never purged.
create function purge_expired_runs(target_ns uuid) returns integer language plpgsql as $$
declare
    policy run_retention%rowtype;
    removed integer;
    total integer := 0;
begin
    for policy in select * from run_retention where ns=target_ns order by mode loop
        delete from run_record where ns=target_ns and id in (
            select id from run_record
            where ns=target_ns and mode=policy.mode and ended_at is not null
              and (policy.max_age is null or ended_at < now() - policy.max_age)
            order by ended_at desc,id desc
            limit (100 - total) offset coalesce(policy.keep_count,0)
        );
        get diagnostics removed = row_count;
        total := total + removed;
    end loop;
    return total;
end $$;

create function maintain_run_history() returns trigger language plpgsql as $$
begin
    perform purge_expired_runs(new.ns);
    return null;
end $$;
create trigger run_retention_on_completion after insert or update of ended_at on run_record
    for each row when (new.ended_at is not null) execute function maintain_run_history();
