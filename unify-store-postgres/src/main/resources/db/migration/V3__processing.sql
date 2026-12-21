alter table draft add column recipe jsonb;
alter table run_record add constraint known_engine check (engine in ('SQLite','DuckDB'));
