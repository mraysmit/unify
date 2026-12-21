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
    reader_id uuid not null,
    reader_version integer not null,
    draft_revision bigint,
    status text not null check (status in ('QUEUED','RUNNING','CANCELLED','FAILED','COMPLETED','ABANDONED')),
    destination text not null default 'NOT_STARTED'
        check (destination in ('NOT_STARTED','COMMITTED','UNKNOWN')),
    engine text not null default 'SQLite',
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
    foreign key (org,ns) references namespace(org,id),
    foreign key (ns,pipeline_id,pipeline_version) references definition_version,
    foreign key (ns,reader_id,reader_version) references definition_version,
    unique (ns,actor,submission),
    check ((mode='PREVIEW' and submission is null and draft_revision is not null)
        or (mode='EXECUTION' and submission is not null and pipeline_id is not null and pipeline_version is not null))
);
create index run_history on run_record(ns,submitted_at desc,id desc);
create index run_queue on run_record(submitted_at,id) where status='QUEUED';
create index run_leases on run_record(lease_until) where status='RUNNING';
