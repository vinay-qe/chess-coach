# Vyuham Chess — System Architecture

## High-Level Architecture

```mermaid
flowchart LR
  User["Browser / Mobile PWA"] -->|"HTTPS"| Next["Frontend (Next.js 16 on Vercel)"]
  Next -->|"Auth / RLS queries"| Supa["Supabase (Auth + Postgres + RLS)"]
  Next -->|"/api/v1/* rewrite"| API["Backend (FastAPI on Vercel)"]
  Next -->|"/api/auth/lichess/*"| LichessOAuth["Lichess OAuth 2.0 (PKCE S256)"]
  API -->|"JWT verify + PostgREST"| Supa
  API -->|"NDJSON (evals/clocks/opening)"| LichessAPI["Lichess API"]
  API -->|"Serial monthly archives + ETag"| ChessCom["Chess.com PubAPI"]
  API -->|"Ratings lookup"| OTB["CFC / FIDE"]
```

## Components

### 1. Frontend (`frontend/`)
- **Framework:** Next.js 16 (App Router, `cacheComponents: true`) + Tailwind CSS 4.
- **Chess Engine & UI:** `@lichess-org/chessground` for interactive boards and arrows, `chess.js` for client-side move legality and PGN playback, and **Stockfish 19 Lite Single-Threaded WASM** (`public/stockfish/stockfish-19-lite-single.{js,wasm}`, 1.8 MB, no COOP/COEP headers) running in a browser Web Worker (`src/lib/chess/stockfishWorker.ts`) for live EvalBar, MultiPV SAN lines, and best-move arrows in `/studio`.
- **Opening SM-2 & Offline Cache (`Task 4.1A`):** Modified SuperMemo-2 scheduler (`src/lib/training/sm2.ts`), URL-targeted single-branch pre-round warm-up parser (`src/lib/chess/warmupParser.ts` for `/openings?eco=...&moves=...&color=...&opponent=...`), IndexedDB offline cache & append-only drill event log (`src/lib/storage/offlineDb.ts`), and Last-Write-Wins (LWW) Supabase `opening_nodes` sync (`src/lib/training/openingsStore.ts`).
- **PWA:** `public/manifest.webmanifest` (`Vyuham Chess` / `Vyuham`), `public/sw.js` (`static-v4` + `pages-v1`, caching static assets, `/stockfish/*`, and network-first offline shells for `/openings`, `/studio`, and `/dashboard`), Crowned King icon set (`public/icons/`), and `InstallPwaBanner`.
- **Same-Origin API Proxy:** `next.config.ts` rewrites `/api/v1/:path*` to `BACKEND_URL` so browser requests avoid CORS issues while Next.js handles `/auth/callback` and `/api/auth/lichess/*` directly.
- **Session Guard:** `src/proxy.ts` + `src/lib/supabase/middleware.ts` validates Supabase sessions via `supabase.auth.getUser()`, allowing `/login`, `/reset-password`, and `/auth/callback` through without a session.

### 2. Backend (`backend/`)
- **Framework:** Python 3.12 + FastAPI (`app/main.py`).
- **Auth Verification (`app/core/security.py`):** Verifies Supabase Bearer JWTs using JWKS (`RS256`/`ES256`) or legacy `HS256` secret and forwards the user JWT to PostgREST so RLS remains enforced.
- **API Routers (`app/api/v1/`):**
  - `health.py`: `/api/v1/health`, `/api/v1/me`
  - `games.py`: PGN/FEN validation via `python-chess`
  - `lichess.py`: Live Lichess profile ratings, TPR, recent games, and opening aggregates
  - `studies.py`: Lichess study & PGN import with variations, comments, shapes, and evals
  - `ratings.py`: CFC & FIDE rating lookup
  - `sync.py`: `POST /api/v1/sync/games` multi-profile game sync

### 3. Authentication & OAuth Flows

1. **Email / Password:** Standard Supabase Auth on `/login`, with password reset at `/reset-password` and branded HTML templates in `supabase/templates/`.
2. **Google OAuth:**
   - `/login` calls `supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo: "${origin}/auth/callback" } })`.
   - `/auth/callback/route.ts` exchanges the PKCE code via `supabase.auth.exchangeCodeForSession(code)` and redirects to `/dashboard`.
3. **Lichess PKCE OAuth 2.0 (`client_id=vyuham-chess-web`):**
   - `GET /api/auth/lichess/start` generates an RFC 7636 verifier, `S256` `code_challenge`, and `state`, stores `{ state, verifier, next }` in an `HttpOnly`, `SameSite=Lax` cookie (`vyuham_lichess_pkce`), and redirects to `https://lichess.org/oauth`.
   - `GET /api/auth/lichess/callback` validates `state`, exchanges the code at `https://lichess.org/api/token`, fetches `https://lichess.org/api/account`, merges the username into `profiles.lichess_handles`, and stores the bearer token in `linked_accounts`.
   - When triggered from `/login` without an active session (and `SUPABASE_SERVICE_ROLE_KEY` is configured), the callback provisions/signs in a Supabase session via Admin magic-link OTP exchange and redirects straight to `/dashboard`.

### 4. Multi-Profile Serial Game Sync (`POST /api/v1/sync/games`)
- **Lichess NDJSON:** Fetches `https://lichess.org/api/games/user/{handle}` with `evals=true`, `opening=true`, `clocks=true`, `pgnInJson=true`, optional `since`, and `Authorization: Bearer <token>` when linked.
- **Chess.com Serial Archives:** Fetches monthly archives strictly **one request at a time** (no `asyncio.gather`) with `User-Agent: VyuhamChess/1.0 (contact: support@vyuhamchess.com)`, `ETag` / `If-None-Match` (`304 Not Modified` skipping), and exponential / `Retry-After` backoff on HTTP `429`.
- **Canonical Deduplication:** Every PGN is validated and replayed via `python-chess`, hashed as:
  ```text
  canonical_hash = sha256(f"{white.lower()}|{black.lower()}|{utc_date}|{result}|{uci_moves}")
  ```
  and upserted into `public.games` via PostgREST `ON CONFLICT (user_id, canonical_hash) DO NOTHING`.

### 5. Database Schema & Row-Level Security (`supabase/migrations/`)
Defined in `supabase/migrations/20261209_sprint1_schema.sql` (plus `20261208000000_studies.sql`):

| Table | Purpose | Key Constraints |
| --- | --- | --- |
| `public.profiles` | User profile, `lichess_handles[]`, `chesscom_handles[]`, `cfc_id`, `fide_id`, `target_rating`, `theme_preference` | PK `user_id -> auth.users`, auto-insert trigger on signup |
| `public.linked_accounts` | OAuth provider tokens & sync metadata | Unique `(user_id, provider, handle)` |
| `public.linked_accounts_public` | Client-safe view (`security_invoker = true`) omitting `access_token` | Column-level revoke blocks `anon`/`authenticated` from reading `access_token` |
| `public.games` | Synced & imported games with PGN and phase accuracies | Unique `(user_id, canonical_hash)` |
| `public.mistakes` | Mistake-to-puzzle items with severity, motifs, and SM-2 review state | FK `game_id -> games`, unique `(game_id, ply)` |
| `public.opening_nodes` | Per-user repertoire tree with mastery % and SM-2 schedule | Self-FK `parent_id`, optional `verified_game_id -> games` |
| `public.studies` / `study_chapters` / `study_line_progress` | Imported Lichess/PGN studies and drill progress | Owned by `owner_id` / `user_id` |

Every user table has RLS enabled with policies scoped to `auth.uid() = user_id` (or `owner_id` for legacy study tables).
