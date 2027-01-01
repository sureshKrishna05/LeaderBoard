#!/usr/bin/env bash
set -euo pipefail

# Multi-scenario rigorous stress test across BOTH app-1 and app-2 inside the
# private `dit-leaderboard_tunnel` network.
#
# Usage on the server:
#   bash tests/load/run-rigorous-test.sh <EVENT_ID> [PARTICIPANT_ID]

EVENT_ID="${1:-}"
PARTICIPANT_ID="${2:-}"

echo "=== PRE-TEST READINESS ==="
docker compose exec -T app-1 wget -qO- http://127.0.0.1:3000/api/health/ready; echo ""
docker compose exec -T app-2 wget -qO- http://127.0.0.1:3000/api/health/ready; echo ""

echo "=== PRE-TEST DOCKER STATS ==="
docker stats --no-stream --format "table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}"

echo "=== STARTING RIGOROUS K6 SUITE (1,000 VU DUAL-REPLICA + NAT + SSE CHURN) ==="
docker run --rm -i \
  --network dit-leaderboard_tunnel \
  -v "$(pwd)/tests/load:/scripts:ro" \
  -e CONFIRM_AUTHORIZED_TARGET=yes \
  -e TARGETS="http://app-1:3000,http://app-2:3000" \
  -e EVENT_ID="${EVENT_ID}" \
  -e PARTICIPANT_ID="${PARTICIPANT_ID}" \
  grafana/k6:0.55.0 run /scripts/k6-rigorous.js

echo "=== POST-TEST DOCKER STATS ==="
docker stats --no-stream --format "table {{.Name}}\t{{.CPUPerc}}\t{{.MemUsage}}\t{{.MemPerc}}"

echo "=== POST-TEST READINESS (verifies clean recovery & zero leaks) ==="
docker compose exec -T app-1 wget -qO- http://127.0.0.1:3000/api/health/ready; echo ""
docker compose exec -T app-2 wget -qO- http://127.0.0.1:3000/api/health/ready; echo ""
