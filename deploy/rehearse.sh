#!/bin/sh
# Disposable, local-only acceptance run; never reuses the team's normal volumes.
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
python=${PYTHON:-python3}
port=${POLKA_REHEARSAL_PORT:-15180}

case "$port" in
  ''|*[!0-9]*) echo "POLKA_REHEARSAL_PORT must be a TCP port" >&2; exit 2 ;;
esac
if ! [ "$port" -ge 1024 ] 2>/dev/null || ! [ "$port" -le 65535 ] 2>/dev/null; then
  echo "POLKA_REHEARSAL_PORT must be in 1024-65535" >&2
  exit 2
fi
"$python" -c 'import httpx' || {
  echo "Install httpx in a virtual environment and set PYTHON to its python executable." >&2
  exit 2
}
"$python" -c 'import socket, sys; s = socket.socket(); s.bind(("127.0.0.1", int(sys.argv[1])))' "$port"

# A different project name for each run isolates containers and both named volumes.
project=polka-rehearsal-$(openssl rand -hex 6)
POSTGRES_PASSWORD=$(openssl rand -hex 32)
POLKA_PORT=$port
PUBLIC_BASE_URL=http://127.0.0.1:$port
COOKIE_SECURE=false
export POSTGRES_PASSWORD POLKA_PORT PUBLIC_BASE_URL COOKIE_SECURE

compose() {
  docker compose --env-file /dev/null -p "$project" -f "$root/compose.yaml" "$@"
}
cleanup() {
  original=$?
  trap - EXIT
  if ! compose down --volumes; then
    echo "Cleanup failed for temporary project $project" >&2
    [ "$original" -ne 0 ] || original=1
  fi
  exit "$original"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
compose up -d --build --wait --wait-timeout 240
TEST_URL="$PUBLIC_BASE_URL" "$python" "$root/deploy/acceptance.py" "$@"
