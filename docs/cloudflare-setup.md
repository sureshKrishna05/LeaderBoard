# Cloud Server Deployment Guide (Cloudflare Tunnel + Docker + Grafana/Loki)

This stack runs **with zero Nginx** and **zero open HTTP/HTTPS ports**. Only outbound Cloudflare Tunnel connections leave the server, and Grafana/Loki are bound strictly to `127.0.0.1` for local / SSH-tunnel access.

## 1. Prepare the Server

- Ubuntu 24.04 (recommended 2–4 vCPU, 4–8 GB RAM) with Docker + Docker Compose plugin installed.
- Lock down the firewall (`ufw`):
  ```bash
  sudo ufw default deny incoming
  sudo ufw default allow outgoing
  sudo ufw allow OpenSSH   # Better: restrict to your IP or Tailscale interface
  sudo ufw enable
  ```
  Verify ports `80`, `443`, `3000`, `3001`, `3100`, `5432`, `6379`, `2000` are **not** allowed.

## 2. Create the Cloudflare Tunnel (`config.yml`)

On your laptop or server (with `cloudflared` installed):

```bash
cloudflared tunnel login
cloudflared tunnel create steam-score
cloudflared tunnel route dns steam-score score.yourdomain.com
```

Copy the generated `<TUNNEL_UUID>.json` credentials file into `cloudflared/credentials.json` on the server:

```bash
cp ~/.cloudflared/<TUNNEL_UUID>.json ./cloudflared/credentials.json
chmod 600 ./cloudflared/credentials.json
```

Create both connector configs from the examples (replacing `YOUR_TUNNEL_UUID` and `score.yourdomain.com`):

```bash
cp cloudflared/config-1.yml.example cloudflared/config-1.yml
cp cloudflared/config-2.yml.example cloudflared/config-2.yml
```

## 3. Configure Environment Variables

```bash
cp .env.example .env
chmod 600 .env
```

Generate strong secrets for:
- `POSTGRES_PASSWORD`
- `REDIS_PASSWORD`
- `ADMIN_PASSWORD` (used once to bootstrap the single fixed PostgreSQL admin user)
- `GRAFANA_ADMIN_PASSWORD`
- `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY`: `openssl rand -base64 32` (must be identical across `app-1` and `app-2`)

## 4. Cloudflare Dashboard Settings

1. **SSL/TLS:** Set mode to **Full (strict)**, enable **Always Use HTTPS**, **TLS 1.3**, and **HSTS**.
2. **Security → WAF → Rate limiting rules** (Free plan gives 1 rule):
   - Match: `(http.request.uri.path contains "/admin/login" and http.request.method eq "POST")`
   - Threshold: `5` requests per `10` seconds (or `60` seconds) per IP → Action: **Block** (or Managed Challenge).
3. **Security → Bots:** Optionally enable **Bot Fight Mode** and verify mobile judge QR flows don't get challenged.
4. **Zero Trust → Networks → Tunnels:** After starting Docker Compose, confirm `steam-score` shows **2 healthy connectors**.

## 5. Launch the Stack

```bash
docker compose up -d --build
docker compose ps
```

Optional nightly PostgreSQL backups (14-day retention):

```bash
docker compose --profile backup up -d backup
```

## 6. Access Grafana & Live Logs (Localhost Only)

From your local machine:

```bash
ssh -L 3001:127.0.0.1:3001 user@your-server-ip
```

Open `http://localhost:3001`, sign in with `GRAFANA_ADMIN_USER` / `GRAFANA_ADMIN_PASSWORD`, and open **Operations → DIT Leaderboard Operations** for real-time logs, rate-limit hits, auth events, score rate, and per-replica load distribution.

## 7. First Hackathon Setup

1. Go to `https://score.yourdomain.com/admin/login` and sign in with `ADMIN_PASSWORD`.
2. Create a new event, configure stages/criteria, and bulk-upload your `.xlsx` participant sheet directly in the Admin UI.
3. Share the printed QR sheet with judges and open the Leaderboard page for real-time updates.

## 8. Post-Cutover Cleanup

- Revoke the old Firebase service account key in Google Cloud / Firebase Console.
- Delete old Firebase keys from any local `.env.local` copies.
