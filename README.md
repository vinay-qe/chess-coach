# Vyuham Chess

**Structured Chess Mastery** — a competitive chess training hub and mobile PWA that turns your own games into structured daily training.

## What Vyuham Chess Does

- **Unified Rating Ledger:** Track OTB ratings (CFC & FIDE lookup) alongside live Lichess and Chess.com profiles in one dashboard.
- **Mistake-to-Puzzle Queue:** Automatically converts inaccuracies, mistakes, and blunders from your synced games and studies into interactive tactical drills with hints, solution reveal, and resolution tracking.
- **Gated Opening Mastery:** Drill your White and Black repertoire move-by-move on an interactive Chessground board with mastery gates and spaced repetition.
- **Studies & Coach Repertoires:** Import your own or your coach's Lichess studies and PGNs, preserving variations, arrows, comments, and engine evaluations.
- **Analysis Studio:** Interactive board with evaluation bar, blunder/mistake/accuracy badges, and scoresheet navigation.
- **Installable Mobile PWA:** Works on desktop and mobile with home-screen installation, offline-ready shell, and one-click Lichess & Google sign-in.

## Documentation

All technical documentation lives in [`docs/`](./docs/):

- **[System Architecture](./docs/ARCHITECTURE.md)** — Tech stack, auth & PKCE OAuth flows, serial game sync pipeline, database schema, and Row-Level Security (RLS).
- **[Development & Deployment Guide](./docs/DEVELOPMENT.md)** — Local setup, environment variables, Supabase migrations, Google/Lichess OAuth configuration, testing, and Vercel deployment.

## Repository Overview

```text
├── frontend/   # Next.js 16 PWA (React, Tailwind CSS 4, Chessground, chess.js)
├── backend/    # Python 3.12 FastAPI service (python-chess, Lichess/Chess.com/CFC/FIDE sync)
├── supabase/   # PostgreSQL schema migrations, RLS policies, and branded auth email templates
└── docs/       # Architecture, setup, API, and deployment documentation
```
