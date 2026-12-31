# DIT Leaderboard (`dit-leaderboard`)

Self-hosted real-time competition scoring built with **Next.js 16**, **PostgreSQL 16 (Drizzle ORM)**, **Redis 7**, **Docker Compose**, **Cloudflare Tunnel (HA)**, and **Grafana / Loki / Alloy** observability.

Judges redeem a single-use invite link (or await approval from a shared event QR), score dynamically configured stages and criteria, and scores stream live to the leaderboard over Server-Sent Events (SSE) backed by Redis Pub/Sub.

---

## Architecture

```
Public Internet (HTTPS / SSE)
  └── Cloudflare Edge (TLS · DDoS · WAF Rate Limits · Tunnel Load Balancing)
        ├── cloudflared-1 (config-1.yml) ──► app-1:3000 ─┐
        └── cloudflared-2 (config-2.yml) ──► app-2:3000 ─┤
                                                         ├── PostgreSQL 16 (backend internal)
                                                         └── Redis 7 (Pub/Sub + Rate Limiting)

Localhost-Only Observability (127.0.0.1 on server)
  docker-socket-proxy (read-only) ──► Alloy ──► Loki (127.0.0.1:3100) ◄── Grafana (127.0.0.1:3001)
```

- **No Nginx** and **zero open HTTP/HTTPS host ports** (`80/443/3000/5432/6379/2000` stay closed).
- **2 paired `cloudflared` connectors** (`2026.12.2`) provide automatic load balancing and failover across `app-1` and `app-2`.
- **Single-user PostgreSQL admin auth** (`scrypt` hash + SHA-256–hashed revocable sessions).
- **Event-bound opaque judge sessions** (256-bit single-use `/invite/<token>` links, pending approval for shared QR, scoring pause independent of hiding results, idempotency keys, optimistic revision locking, append-only `score_revisions`, and transactional `score_outbox`).

---

## Key Features

- **Dynamic stages & criteria** — configure multiple scoring stages and per-criterion max points in the Admin UI.
- **Hardened judge onboarding** — one-time invitation links (never burned by link previews) or shared QR enrollment with owner approval; revoke/reissue without losing scores.
- **Real-time leaderboard** — SSE + Redis Pub/Sub with 15 s heartbeats, visibility enforcement (`hidden` / `live` / `revealed`), and instant stream termination on hide.
- **Independent scoring pause** — pause/resume writes cleanly without losing judges' unsent drafts.
- **Safe spreadsheet import & export** — powered by `exceljs` (replaces legacy `xlsx`) with bounded server-side parsing (`/api/events/[eventId]/import`), formula-safe literal string XLSX exports, and neutralized CSV exports (`/api/events/[eventId]/export`).
- **PWA (network-only for sensitive routes)** — versioned custom `public/sw.js` caches only immutable static assets and purges legacy caches on activation/logout.
- **Security & rate limiting** — dual-layer Cloudflare WAF + Redis Lua rate limits (`cf-connecting-ip`), structured Pino JSON logs with route-template redaction, CSP Report-Only, HSTS, COOP, and non-root read-only containers.
- **Encrypted nightly backups** — optional `backup` Compose profile (`pg_dump` + gzip + optional AES-256-CBC encryption + SHA-256 checksum).

---

## Tech Stack

- **Framework:** Next.js 16.2.1 (App Router, Turbopack, Standalone output, `src/proxy.ts`), React 19, TypeScript
- **Database:** PostgreSQL 16 + Drizzle ORM (`drizzle-kit` versioned migrations)
- **Cache / Pub/Sub / Rate Limiting:** Redis 7 (`ioredis`)
- **Validation & Logging:** Zod 4, Pino, `exceljs`
- **UI:** Tailwind CSS 4, shadcn/ui, framer-motion, Recharts, `react-qr-code`
- **Infrastructure:** Docker Compose, Cloudflare Tunnel (`cloudflared:2026.12.2`), `docker-socket-proxy:0.3.0`
- **Observability:** Grafana 11, Loki 3, Grafana Alloy v1.5 (8 provisioned LogQL alert groups)
- **Testing:** Vitest (unit/regression), Playwright (E2E), `k6` (staged load tests)

---

## Quick Start (Self-Hosted Deployment)

### Prerequisites

- Linux server (Debian 12/13 or Ubuntu 24.04) with Docker + Docker Compose plugin
- `cloudflared` installed and authenticated (`cloudflared tunnel login`)
- Domain managed on Cloudflare DNS

### 1. Create a Dedicated Cloudflare Tunnel

```bash
cloudflared tunnel create dit-leaderboard
cloudflared tunnel route dns dit-leaderboard score.yourdomain.com

cp ~/.cloudflared/<NEW_TUNNEL_UUID>.json cloudflared/credentials.json
sudo chown 65532:65532 cloudflared/credentials.json
sudo chmod 600 cloudflared/credentials.json

cp cloudflared/config-1.yml.example cloudflared/config-1.yml
cp cloudflared/config-2.yml.example cloudflared/config-2.yml
# Replace YOUR_TUNNEL_UUID and score.yourdomain.com in both files
```

### 2. Configure Environment

```bash
cp .env.example .env
chmod 600 .env
```

Fill in strong unique secrets (see `.env.example` for every field):
- `POSTGRES_PASSWORD` (owner/migration role `steam_owner`)
- `POSTGRES_APP_PASSWORD` (runtime DML-only role `steam_app`)
- `REDIS_PASSWORD`
- `ADMIN_PASSWORD` (minimum **14 characters**; passphrases recommended)
- `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` (`openssl rand -base64 32` — shared across replicas)
- `BACKUP_PASSPHRASE` (optional AES-256 encryption for backups)
- `GRAFANA_ADMIN_PASSWORD`

### 3. Launch the Stack

```bash
docker compose up -d --build
docker compose --profile backup up -d backup   # optional nightly backups
docker compose ps
```

### 4. Access Services

| Service | Address |
| --- | --- |
| **Web App (public via Cloudflare Tunnel)** | `https://score.yourdomain.com` |
| **Grafana (localhost-only)** | `http://127.0.0.1:3001` (use SSH tunnel) |
| **Loki API (localhost-only, no UI)** | `http://127.0.0.1:3100/ready` |
| **Liveness Probe** | `/api/health` |
| **Readiness Probe (internal only)** | `/api/health/ready` |

SSH tunnel to Grafana from your laptop:

```bash
ssh -p <ssh-port> -L 3001:127.0.0.1:3001 <user>@<server-ip>
```

---

## Local Development & Verification

```bash
npm install

# Database migrations & initial admin bootstrap (requires local PostgreSQL)
npm run db:generate
npm run db:migrate
npm run db:bootstrap-admin

# Dev server & checks
npm run dev
npx tsc --noEmit
npx vitest run
npm run build
```

### Staged Load Testing (`k6`)

Run inside the server's private `dit-leaderboard_tunnel` network against a disposable test event:

```bash
# Conservative ramp up to 500 VUs
bash tests/load/run-load-test.sh http://app-1:3000 <TEST_EVENT_ID> false

# Opt-in ramp up to 1,000 VUs (watch `docker stats` in a second terminal)
bash tests/load/run-load-test.sh http://app-1:3000 <TEST_EVENT_ID> true
```

---

## Documentation

- [docs/operator-runbook.md](docs/operator-runbook.md) — judge onboarding, cutover, rollback, encrypted backup/restore drill, session revocation, secret rotation, and alert runbooks
- [docs/cloudflare-setup.md](docs/cloudflare-setup.md) — Cloudflare Dashboard WAF/TLS/Bot settings
- [docs/remediation-report.md](docs/remediation-report.md) — security & integrity remediation status (F-01 through F-23)

---

## Project Structure

```
dit-leaderboard/
├── src/
│   ├── app/
│   │   ├── page.tsx                          # Landing page
│   │   ├── admin/login/                      # Admin login
│   │   ├── (admin-auth)/admin/               # Auth-gated dashboard, event manager, QR/invites
│   │   ├── invite/[token]/                   # Explicit one-time judge invite redemption
│   │   ├── score/[token]/                    # Verified judge list / shared QR enrollment
│   │   ├── event/[id]/leaderboard/           # Live SSE leaderboard
│   │   ├── card/[eventId]/[participantId]/   # Shareable score cards + OG image
│   │   └── api/                              # Health, scores, SSE stream, import, export
│   ├── db/                                   # Drizzle schema, migrations, roles, admin bootstrap
│   ├── lib/                                  # Actions, auth, rate-limit, Redis, outbox, visibility, logger
│   ├── hooks/                                # useScores (SSE EventSource client)
│   ├── components/                           # UI components & service worker registration
│   ├── proxy.ts                              # Next.js 16 proxy (headers, request ID, redacted logs)
│   └── instrumentation.ts                    # Startup env validation & error logging
├── cloudflared/                              # Connector config examples (secrets gitignored)
├── observability/                            # Loki, Alloy, Grafana dashboard & alert provisioning
├── tests/load/                               # Staged k6 load-test scripts
├── docs/                                     # Runbook, Cloudflare guide, remediation report
├── Dockerfile                                # Multi-stage standalone + migrator + backup images
├── docker-compose.yml                        # Full self-hosted stack
└── public/                                   # Custom static-only sw.js, manifest, icons
```

## License

MIT
