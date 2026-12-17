#!/usr/bin/env bash
# Restores a backup of the HML database as a read-only reference database
# (erp_po_totvs_hml_antes_teste), to compare with what the manual process test writes into HML.
# Usage: restore-hml-reference.sh /var/backups/import-erp/erp_po_totvs_hml_pre_process_test_<UTC>.dump
# Run it BEFORE the reset, while HML still has the data of the dump: the counts are compared with the live HML.
set -euo pipefail

dump=${1:-}
reference=erp_po_totvs_hml_antes_teste
live=erp_po_totvs_hml
if [[ -z ${dump} || ! -s ${dump} ]]; then
  echo "Usage: $0 <dump file>" >&2
  exit 1
fi
container=$(docker ps --filter name=postgres_postgres --format '{{.ID}}' | head -n 1)
if [[ -z ${container} ]]; then
  echo 'postgres_postgres container not found' >&2
  exit 1
fi
psql_in() { docker exec "$container" sh -lc 'psql -U "${POSTGRES_USER:-postgres}" -d "$1" -Atc "$2"' sh "$1" "$2"; }

exists=$(psql_in postgres "SELECT count(*) FROM pg_database WHERE datname = '${reference}'")
if [[ ${exists} != 0 ]]; then
  echo "Database ${reference} already exists; it is never overwritten. Ask for its removal explicitly." >&2
  exit 1
fi

dump_bytes=$(stat -c %s "$dump")
free_bytes=$(docker exec "$container" sh -lc 'df -P -B1 "${PGDATA:-/var/lib/postgresql/data}" | awk "NR==2 {print \$4}"')
if [[ ! ${free_bytes} =~ ^[0-9]+$ ]] || (( free_bytes < dump_bytes * 2 )); then
  echo "Not enough free space for the restore: ${free_bytes} bytes free, the dump has ${dump_bytes} bytes (needs twice)." >&2
  exit 1
fi

docker exec "$container" sh -lc 'createdb -U "${POSTGRES_USER:-postgres}" "$1"' sh "$reference"
docker exec -i "$container" sh -lc 'exec pg_restore -U "${POSTGRES_USER:-postgres}" -d "$1" --no-owner --no-acl' sh "$reference" < "$dump"

for table in migration.schema_migration procurement.purchase_order imports.import_process procurement.purchase_request; do
  want=$(psql_in "$live" "SELECT count(*) FROM ${table}")
  have=$(psql_in "$reference" "SELECT count(*) FROM ${table}")
  printf '%s: live %s, reference %s\n' "$table" "$want" "$have"
  if [[ ${want} != "${have}" ]]; then
    echo "Counts differ for ${table}: the dump is not the current state of ${live}. ${reference} was left for inspection." >&2
    exit 1
  fi
done

psql_in postgres "ALTER DATABASE \"${reference}\" SET default_transaction_read_only = on" >/dev/null
psql_in postgres "REVOKE CONNECT ON DATABASE \"${reference}\" FROM PUBLIC" >/dev/null
if psql_in "$reference" "CREATE TABLE public.zz_write_probe (i int)" >/dev/null 2>&1; then
  echo "${reference} accepted a write: it is not read only." >&2
  exit 1
fi
printf 'Reference database %s is ready and read only.\n' "$reference"
exit 0
