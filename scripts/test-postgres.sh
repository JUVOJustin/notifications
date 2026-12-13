#!/usr/bin/env bash
# Isolated test cluster. Only the current OS user can reach its Unix socket.
set -euo pipefail

bin="${POSTGRES_BIN:-$(pg_config --bindir)}"
folder="$(mktemp -d)"
cleanup() {
  if test -f "$folder/data/postmaster.pid"; then
    "$bin/pg_ctl" -D "$folder/data" -m fast -w stop
  fi
  rm -rf -- "$folder"
}
trap cleanup EXIT

"$bin/initdb" -D "$folder/data" --no-sync --auth=trust --encoding=UTF8 --locale=C --username=test > "$folder/init.log"
printf "listen_addresses = ''\nunix_socket_directories = '%s'\n" "$folder" >> "$folder/data/postgresql.conf"
"$bin/pg_ctl" -D "$folder/data" -l "$folder/server.log" -w -t 20 start
NOTIFY_TEST_POSTGRES="postgresql://test@localhost/postgres?host=$folder" pnpm run test:postgres
