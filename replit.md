# JEE Prep Hub — Workspace

## Overview

pnpm monorepo with two main packages:
- `artifacts/jee-prep` — React 19 + Vite + Tailwind frontend (port 5000 dev)
- `artifacts/api-server` — Express 5 backend for YouTube/Spotify streaming (port 8080)

## Stack

- **Monorepo**: pnpm workspaces
- **Frontend**: React 19, Vite, Tailwind CSS, wouter router, framer-motion
- **Backend**: Express 5, yt-dlp (Nix), piped proxy
- **Auth**: Local (localStorage `user` key, any username/password accepted)
- **Storage**: All data in localStorage + IndexedDB for audio blobs
- **Build**: Vite (dev + static export)

## Key localStorage Keys

| Key | Purpose |
|-----|---------|
| `jee_tasks` | Todos |
| `jee_today_marked` | Daily marked items |
| `jee_cal_events` | Calendar events |
| `jee_tm_timers` / `jee_tm_alarms` | Timers/alarms |
| `jee_playlists` | Music playlists + songs |
| `jee_pdf_sections_v3` | PDF viewer sections |
| `jee_tags` | Global tags |
| `jee_daily_records` | Streak daily records |
| `jee_vid_sections_v1` | Video sections |
| `jee_vid_notes_v1` | Video notes |
| `jee_vid_resume` | Video resume positions |
| `jee_streak_data` / `jee_streak_records` | Streak data |
| `jee_admin_timeline` | Admin timeline entries |
| `jee_backup_history` | Backup export history (up to 50 records) |
| `pdf_anno_*` | PDF annotations |
| `theme`, `user` | Settings |

## Features

- **Dashboard**: Stats, streak tracker, todos, timers, alarms
- **Calendar**: Events with color/type tags
- **Music**: Playlists, YouTube (via `/api/stream`), local file upload, Spotify embed
- **PDF Viewer**: Multi-section PDF reader with annotations
- **Video**: YouTube/local video sections with notes
- **Admin Panel**: Stats charts, timeline, backup/restore system

## Backup System (AdminPage.tsx)

Enhanced ZIP export that includes:
- `backup.json` — all localStorage data (jee_*, pdf_anno_*, theme, user)
- `manifest.txt` — IP address, date/time, username, full data summary
- Backup history stored in `jee_backup_history` (up to 50 records)
- Backup History section in admin panel shows all past backups

## Static Website Export

`artifacts/jee-prep/Website/` — fully compiled static HTML/CSS/JS

Build command:
```
cd artifacts/jee-prep && pnpm exec vite build --config vite.static.config.ts
```

- Uses `VITE_STATIC_BUILD=true` so YouTube songs use the YouTube IFrame API instead of the backend `/api/stream`
- Includes `.htaccess` for SPA routing on Apache (InfinityFree, etc.)
- Upload the entire `Website/` folder to any static host or shared hosting

## YouTube Music in Static Mode

When `VITE_STATIC_BUILD=true`, `MusicContext.tsx` detects `yt:` URLs and uses the YouTube IFrame Player API (hidden iframe) instead of the backend stream proxy. This allows full YouTube playback on any static host.

## Workflows

- `artifacts/jee-prep: web` — frontend dev server (port 5000)
- `artifacts/api-server: API Server` — backend (port 8080)
- Frontend proxies `/api/*` → backend in dev mode

## Key Commands

```bash
# Dev
pnpm --filter @workspace/jee-prep run dev
pnpm --filter @workspace/api-server run dev

# Build static Website folder
cd artifacts/jee-prep && pnpm exec vite build --config vite.static.config.ts
```
