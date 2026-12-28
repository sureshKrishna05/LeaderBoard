# Operator Runbook — `steam-score` (Self-Hosted Cloudflare Tunnel Stack)

## 1. Configuration & Secrets Setup

1. Copy `.env.example` to `.env` (`chmod 600 .env`). Never commit `.env` or `cloudflared/credentials.json`.
2. Generate distinct strong secrets:
   - `POSTGRES_PASSWORD` (owner/migration role `steam_owner`)
   - `POSTGRES_APP_PASSWORD` (runtime DML-only role `steam_app` — cannot execute DDL)
   - `REDIS_PASSWORD` (written to tmpfs config inside container, never in CLI argv)
   - `ADMIN_PASSWORD` (minimum **14 characters**; passphrases recommended)
   - `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`: `openssl rand -base64 32` (**must match** on `app-1` and `app-2`)
   - `BACKUP_PASSPHRASE` (used for AES-256-CBC PBKDF2 encrypted backups)
   - `GRAFANA_ADMIN_PASSWORD`
3. Cloudflare Tunnel (`config-1.yml`, `config-2.yml`):
   - Copy `cloudflared/config-1.yml.example` → `cloudflared/config-1.yml` and `config-2.yml.example` → `cloudflared/config-2.yml`.
   - Set `tunnel:` UUID and `hostname:`. Metrics stay bound to `127.0.0.1:2000`.
   - Close inbound ports `80`, `443`, `3000`, `3001`, `3100`, `5432`, `6379`, `2000` in `ufw`. Allow SSH only from trusted IP/Tailscale.

> **Important:** Changing `POSTGRES_PASSWORD` or `POSTGRES_APP_PASSWORD` in `.env` does **not** automatically update existing roles inside an initialized PostgreSQL volume. Run `ALTER ROLE ... WITH PASSWORD ...;` via `psql` first, then update `.env` and recreate dependent containers.

## 2. Judge Onboarding Workflow

- **Recommended — Single-Use Individual Invite:**
  1. In Admin → Event → **Access, Visibility & Pause Controls**, enter the judge's display name and click **Create Invite**.
  2. Copy the one-time `/invite/<token>` link immediately (only its SHA-256 digest is persisted).
  3. The judge taps **Activate Judge Session** on the confirmation page (link previews via `GET` do **not** burn the invite).
  4. The browser redirects to clean `/score/<eventId>` with an opaque `HttpOnly` cookie bound to that judge & event.
- **Reissue Without Losing Scores:** Click **Reissue Invite** on the judge row; old unused invites are revoked while all prior scores remain tied to the stable `judgeId`.
- **Shared Event QR Fallback:** Rotating the shared QR generates a 256-bit token (`/score/<sharedToken>`). Scanning opens a check-in form creating a **`pending`** judge record; the organizer must click **Approve** before any score write is allowed.
- **Revoke:** Click **Revoke** to immediately mark the judge `revoked` and invalidate all active sessions and pending invites.

## 3. Scoring Pause vs. Result Visibility

- **Pause Scoring (`Pause Scoring` button):** Sets `events.scoring_paused = true`. Blocks `submitScore` and `markNoShow` inside the DB transaction while keeping judges' unsent drafts on screen. Independent of result visibility and QR tokens.
- **Hide Results (`Hide Results` button):** Sets `events.leaderboard_mode = "hidden"`, increments `visibility_version`, writes a transactional `visibility_change` outbox row, invalidates snapshots, and immediately closes public SSE streams. Owner dashboard & authorized scoring continue working.

## 4. Coordinated Migration & Cutover Procedure

1. **Pause scoring** on active events and verify zero in-flight requests.
2. **Take a verified backup** (`pg_dump` + gzip + checksum + optional `openssl` encryption).
3. **Test migration on a disposable copy first**: run `npx drizzle-kit migrate` against a restored scratch database; compare row counts, totals, ranks, no-shows, and sample exports. Stop on any mismatch.
4. **Drain old writers**, deploy new containers (`docker compose up -d --build migrate` then `app-1`/`app-2`), confirm `/api/health/ready` returns `200` on both replicas.
5. **Retire legacy short `qrToken` links** by clicking **Rotate Shared QR** on each active event and issuing fresh individual judge invites.
6. **Smoke check** admin login, hidden-mode enforcement, one test judge invite + score submission + cross-replica SSE update.
7. **Resume scoring** explicitly via **Resume Scoring**.

## 5. Rollback Procedure

- If a defect is discovered **before** new scores are committed: redeploy the prior compatible image tags and resume once verified.
- If **new revisions** have already been committed under `0001_last_captain_flint.sql`: keep scoring paused, deploy a compatible protected build (additive schema preserves legacy columns), or reconcile from a separate restored instance without dropping `score_revisions` or `score_outbox`.

## 6. Encrypted Backups & Restore Drill

Start nightly encrypted backups (14-day retention by default, atomic temp write + SHA-256 checksum):

```bash
docker compose --profile backup up -d backup
```

Test restore into a **disposable** database (never overwrite production directly):

```bash
# Verify checksum first
sha256sum -c /backups/steam_score_<TS>.sql.gz.enc.sha256

# Decrypt & restore to isolated scratch DB
openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_PASSPHRASE \
  -in /backups/steam_score_<TS>.sql.gz.enc \
  | gunzip \
  | docker compose exec -T postgres psql -U steam_owner -d steam_score_restore_test
```

Verify row counts (`events`, `participants`, `scores`, `score_revisions`), rankings, and record restore duration. Configure off-host replication (e.g., `rclone` to S3-compatible storage with Object Lock) using your own credentials outside this repo.

## 7. Revoking Sessions & Credential Rotation

- **Revoke all admin sessions without deleting admin users:**
  ```bash
  docker compose exec -T postgres psql -U steam_owner -d steam_score -c "TRUNCATE TABLE sessions;"
  ```
- **Revoke all judge sessions on one event:**
  ```bash
  docker compose exec -T postgres psql -U steam_owner -d steam_score \
    -c "UPDATE judge_sessions SET revoked_at = now() WHERE event_id = '<EVENT_ID>' AND revoked_at IS NULL;"
  ```
- **Rotate secrets:** Update `.env`, rotate DB passwords via `ALTER ROLE` first, rotate `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` identically on both replicas, and recreate containers (`docker compose up -d --force-recreate app-1 app-2 redis grafana`).

## 8. Alert Runbook Anchors (Grafana Localhost: `ssh -L 3001:127.0.0.1:3001 user@server`)

### `#brute-force-login`
Inspect `auth.login.failed` in Loki (`component="http"` / `event="auth.login.failed"`). Block offending IP at Cloudflare WAF if needed; verify no unexpected `auth.login.success`.

### `#rate-limit-surge`
Group `rate_limit.exceeded` by `bucket`. Distinguish venue Wi-Fi NAT congestion (`sse_open` / `enroll_ip`) from abusive scraping or login stuffing.

### `#score-corrections`
Repeated `score.submitted` with `isOverwrite="true"` by one `judgeId`. Verify legitimacy in `score_revisions` (compare `prior_value` vs `new_value`); revoke judge if anomalous.

### `#sse-churn`
High `sse.connected` count indicates reconnect loops, replica restarts, or flooding. Check `app-1`/`app-2` health and `cloudflared` logs.

### `#server-errors`
Inspect `http.request_error` by `routePath` and `digest`. Correlate `requestId` against Cloudflare Security Events.

### `#dependency-failure`
Check `docker compose ps` for `postgres` / `redis`, inspect Redis `INFO memory` (256 MB cap / `noeviction`) and PG connections (`pg_stat_activity`).

### `#heavy-exports`
Inspect `export.completed` rows/durationMs. Confirm requests came from the authorized admin session; lower export concurrency if CPU rises.

### `#privileged-changes`
Verify every `event.deleted`, `event.visibility_updated`, `event.scoring_paused`, `event.qr_rotated`, `auth.sessions_revoked_all`, and `score.admin_correction` matches authorized operator activity.

## 9. Incident Containment Quick Actions

- **Isolate `app-2` without downtime:** `docker compose stop cloudflared-2 app-2` (traffic drains to `cloudflared-1 → app-1`).
- **Pause scoring for one event via DB if UI unavailable:** `UPDATE events SET scoring_paused = true WHERE id = '<EVENT_ID>';`
- **Hide results immediately via DB:** `UPDATE events SET leaderboard_mode = 'hidden', visibility_version = visibility_version + 1 WHERE id = '<EVENT_ID>';`
- **Emergency block at Cloudflare WAF:** Add custom rule matching `/score/` or `/api/events/<id>/scores/stream` → **Block**.
