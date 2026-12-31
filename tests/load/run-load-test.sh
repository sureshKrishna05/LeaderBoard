#!/usr/bin/env bash
set -euo pipefail

# Runs the staged k6 benchmark inside the server's private `dit-leaderboard_tunnel`
# Docker network so traffic tests app-1 / app-2 directly without tripping Cloudflare edge
# rate limits on a single laptop IP.
#
# Usage on the server:
#   bash tests/load/run-load-test.sh http://app-1:3000 [EVENT_ID] [true|false]
#
# Arguments:
#   $1 TARGET_URL      (required, e.g. http://app-1:3000 or http://app-2:3000)
#   $2 EVENT_ID        (optional, ID of a disposable test event)
#   $3 ALLOW_1000_VUS  (optional, "true" to ramp up to 1000 VUs; default "false" stops at 500)

TARGET_URL="${1:-}"
EVENT_ID="${2:-}"
ALLOW_1000_VUS="${3:-false}"

if [[ -z "${TARGET_URL}" ]]; then
  echo "Usage: bash tests/load/run-load-test.sh <TARGET_URL> [EVENT_ID] [ALLOW_1000_VUS]"
  exit 1
fi

case "${TARGET_URL}" in
  http://app-1:3000*|http://app-2:3000*|http://127.0.0.1*|http://localhost*)
    ;;
  *)
    echo "Refusing non-local target '${TARGET_URL}'. Use internal app-1/app-2 or localhost only."
    exit 1
    ;;
esac

echo "Starting k6 against ${TARGET_URL} (event=${EVENT_ID:-none}, allow_1000=${ALLOW_1000_VUS})..."
echo "Tip: watch 'docker stats' in a second terminal to capture peak RAM & CPU!"

docker run --rm -i \
  --network dit-leaderboard_tunnel \
  -v "$(pwd)/tests/load:/scripts:ro" \
  -e TARGET_URL="${TARGET_URL}" \
  -e EVENT_ID="${EVENT_ID}" \
  -e CONFIRM_AUTHORIZED_TARGET=yes \
  -e ALLOW_1000_VUS="${ALLOW_1000_VUS}" \
  -e SIMULATE_CLIENT_IPS=true \
  -e TEST_MODE=mixed \
  grafana/k6:0.55.0 run /scripts/k6-hackathon.js
