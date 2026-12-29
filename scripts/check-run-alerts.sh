#!/bin/sh
# Run once per shared PostgreSQL store. Configure the connection with libpq, e.g. PGSERVICE.
set -eu
unknown() {
    echo 'UNKNOWN run monitor unavailable'
    exit 3
}
seconds=${UNIFY_QUEUE_SECONDS:-60}
case "$seconds" in ''|*[!0-9]*|0*) unknown ;; esac
export PGCONNECT_TIMEOUT=5
result=$(psql -X -qAt -v ON_ERROR_STOP=1 -v queue_seconds="$seconds" 2>/dev/null <<'SQL'
BEGIN READ ONLY;
SET LOCAL statement_timeout = '5s';
WITH counts AS (
    SELECT
        (SELECT count(*) FROM run_record
         WHERE mode='EXECUTION' AND status='QUEUED' AND submitted_at <= now()-make_interval(secs => :'queue_seconds'::integer)) AS queued,
        (SELECT count(*) FROM run_record
         WHERE mode='EXECUTION' AND status IN ('RUNNING','QUEUED') AND lease_until <= now()) AS expired,
        count(*) FILTER (WHERE issue IN ('worker-lease-expired','sensitive-parameters-unavailable')) AS reaped,
        count(*) FILTER (WHERE destination='UNKNOWN') AS uncertain
    FROM run_record
    WHERE mode='EXECUTION' AND ended_at >= now()-interval '15 minutes'
)
SELECT format('%s queue=%s expired=%s unknown=%s',
              CASE WHEN queued+expired+reaped+uncertain > 0 THEN 'CRITICAL' ELSE 'OK' END,
              queued, expired+reaped, uncertain)
FROM counts;
COMMIT;
SQL
) || unknown
case "$result" in
    'OK '*) echo "$result" ;;
    'CRITICAL '*) echo "$result"; exit 2 ;;
    *) unknown ;;
esac
