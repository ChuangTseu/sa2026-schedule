# SIGGRAPH Asia 2026 — Custom Schedule Companion

A fast, offline-first schedule web app for **SIGGRAPH Asia 2026** (Nov 30 – Dec 4, 2026 · Kuala Lumpur Convention Centre / KLCC), built as a clean, mobile-friendly alternative to the official Linklings schedule site.

## Features
- **Instant Full-Text Search** across session titles, individual papers/talks, abstracts, presenters, author institutions (`Google DeepMind`, `NVIDIA`, `ETH Zurich`, `Weta FX`, etc.), topics, and rooms.
- **Parallel-Track Timeline Grid** grouped by **KLCC Room / Floor** (`Level 1`, `Level 3`, `Level 4`…) or **Program Type**, with a live red `NOW` line in Malaysia Time (`MYT / UTC+8`).
- **Inline Paper Drawers** — expand any Technical Papers / Courses / Art Papers session in place to inspect teaser thumbnails, 20-minute sub-slots, author affiliations, and full abstracts without page reloads.
- **Rock-Solid "My Plan"**:
  - Star whole sessions **or** individual papers inside a session.
  - Stored locally in `localStorage` (zero WiFi flakiness) + **automatic overlap/conflict detection**.
  - **1-tap `.ics` export** for Google/Apple Calendar.
  - **1-tap `.ics` import** so you can import favorites already exported from Linklings.
  - **Copy Backup Link** (`#plan=...` URL hash) to sync or back up your starred picks across devices with no account or server.
- **Offline-First PWA** — service worker caches the entire schedule (`data/schedule.json`) so it works reliably inside KLCC auditoriums with weak cell signal.

## Refreshing Schedule Data
```bash
python3 scraper.py
```
Fetches the live program from `https://sa2026.conference-schedule.org/` and regenerates `data/schedule.json` using only the Python 3 standard library.
