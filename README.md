# ArrStack Studio `v0.1.0-beta.1`

Modular Arr media stack configurator and automated Docker deployer with Gluetun VPN kill-switch routing, qBittorrent, Prowlarr, Sonarr, Radarr, Lidarr, Chaptarr (with Bookshelf / Readarr legacy options), Bazarr, Seerr, Recyclarr (TRaSH Guides), Jellyfin, and optional dashboard integrations.

> **Beta Notice:** This is the `0.1.0-beta.1` release. Generated deployment bundles have been audited across 9 simulated OS preset environments (see [`os-preset-install-verification-log.txt`](./os-preset-install-verification-log.txt)), though real-world host edge cases (kernel versions, NAS ACLs, or ISP/VPN quirks) may still appear. Issues and pull requests are welcome.

## What It Generates

Each exported bundle (`<stack-name>-bundle.zip`) includes:

- **`docker-compose.yml` & `.env`** — Compose v2 stack with Gluetun VPN kill-switch routing (`network_mode: service:gluetun`), healthchecks, and unified `/data` hardlink topology (or split bind-mounts when configured).
- **`install.sh`** — Cross-platform installer with `--verify`, `--dry-run`, `--test-vpn`, and Proxmox LXC (`--inside-lxc`) support.
- **`auto-wire.py`** — Post-boot API configurator that wires qBittorrent (Auto-TMM, credentials, categories, seeding policy), Prowlarr (FlareSolverr proxy & indexers), Arr root folders/download clients/Prowlarr sync, and Recyclarr.
- **`backup.sh`, `health.sh`, `uninstall.sh`** — Backup/restore archives, health checks (standard, `--json`, `--cron`), and selective dry-run/confirmed uninstallation.
- **`recyclarr.yml` & optional dashboard/proxy files** — TRaSH Guides sync config, Homepage/Dashy configs or snippets, and optional `Caddyfile`.

## Supported OS Presets

- Linux (Ubuntu / Debian)
- ZFS Pool (Linux)
- TrueNAS SCALE
- Proxmox VE (LXC — privileged & unprivileged, with ZFS dataset & child mount handling)
- External Drive Pool
- Unraid
- Synology DSM
- macOS (Docker Desktop)
- Windows WSL2

## Security Note

Exported configuration `.json` files and generated `.env` files may contain sensitive values (such as VPN credentials, WireGuard keys, qBittorrent WebUI credentials, or webhook URLs). Do **not** commit exported bundles or `.json`/`.env` files containing real secrets to a public repository.

## Local Development

**Requirements:** Node.js 20+ (and Python 3 + Bash if you want live script validation inside `/api/test-bundle`).

```bash
npm install
npm run dev
```

The dev server starts on `http://localhost:3000` (override with `PORT`).

## Production Build & Self-Hosting

```bash
npm install
npm run build
npm start
```

- Default listen port: `PORT=3000`
- No external API keys are required to run the core configurator and bundle generator.
- Because the app includes an Express backend (`server.ts`) for bundle ZIP generation, YAML/script dry-run checks, WireGuard key/handshake validation, alert testing, and optional Docker socket inspection, deploy it to a **Node-capable host** (such as Google Cloud Run, Railway, Render, Fly.io, or a VPS behind Caddy/Nginx) rather than a static-only host like GitHub Pages.

### Backend API Endpoints

- `GET /api/health` — Server status and Docker socket detection
- `GET /api/docker/containers` — Lists local containers when `/var/run/docker.sock` is mounted
- `POST /api/bundle` — Validates config and returns the downloadable `<stack-name>-bundle.zip`
- `POST /api/test-bundle` — Runs pre-flight validation, YAML AST checks, `bash -n`, and `python3 auto-wire.py --dry-run`
- `POST /api/test-vpn` — Validates VPN config and WireGuard keys/handshake parameters
- `POST /api/stack-health` — Probes configured public endpoints / local Gluetun API
- `POST /api/test-alert` — Sends a test Discord or ntfy webhook ping

## Scripts

- `npm run dev` — Start Express + Vite dev server via `tsx server.ts`
- `npm run build` — Build frontend bundle with Vite
- `npm start` — Run production Express server (`NODE_ENV=production tsx server.ts`)
- `npm run lint` — Type-check with `tsc --noEmit`
- `npm run clean` — Remove build outputs

## License

Licensed under the [GNU General Public License v3.0 (GPL-3.0-or-later)](./LICENSE). Any distributed derivative works or modified versions must also be licensed under the GPLv3 with source code made available.
