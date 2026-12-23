-- The file or table that a connected output names. A null name keeps the run identifier or the default file name.
alter table run_record add column output_name text;
