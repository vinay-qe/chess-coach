# Chess Coach

Personal chess training portal. Monorepo:

- `frontend/` Next.js 16 PWA + Tailwind (chessground arrives in Phase 1)
- `backend/` FastAPI (Supabase JWT auth; python-chess and Gemini in later phases)
- `supabase/migrations/` SQL schema, the source of truth

## Setup (Phase 0)

### 1. Supabase (free tier)
1. Create a project at supabase.com.
2. Apply `supabase/migrations/*.sql` (SQL editor, or `supabase db push` with the CLI).
3. Auth → Providers: email enabled. For quick local testing you can turn off "Confirm email".
4. Copy the project URL and anon/publishable key.

### 2. Backend
```bash
cd backend
cp .env.example .env        # set SUPABASE_URL (JWKS verification is the default)
python -m venv .venv && . .venv/bin/activate
pip install -e '.[dev]'
pytest -q
uvicorn app.main:app --reload   # http://localhost:8000/docs
```
Legacy projects that sign JWTs with the shared secret: set `SUPABASE_JWT_SECRET` instead.

### 3. Frontend
```bash
cd frontend
cp .env.example .env.local  # Supabase URL + anon key + API URL
npm install
npm run dev                 # http://localhost:3000
```
Sign up, sign in, and the dashboard should say "Authenticated as <email>". That is the Phase 0 exit check.

The service worker only registers in production builds (`npm run build && npm start`).

## Deployment (zero budget)
- Frontend: Vercel Hobby or Cloudflare Pages. Set the three `NEXT_PUBLIC_*` variables.
- Backend: any Docker host with a free tier (Hugging Face Spaces, Render). It sleeps when idle, so the first call can take 30–60s. Set `SUPABASE_URL` and `CORS_ORIGINS` (your frontend origin).
- `.github/workflows/keepalive.yml` pings Supabase every 3 days. Add repo secrets `SUPABASE_URL` and `SUPABASE_ANON_KEY`.

## Roadmap
See the phase plan in the project discussion: board and games, browser engine, studies + training, scans, puzzles, openings/offline, native wrapper.
