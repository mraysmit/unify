alter table run_record add column skipped integer not null default 0 check (skipped >= 0);
alter table run_record add column output_format text not null default 'CSV';
alter table run_record add column replaces boolean not null default false;
alter table run_record add column phase text;
