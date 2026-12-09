# Development & Deployment Guide

## Prerequisites
- Node.js 22+ (`npm`)
- Python 3.12+ (`venv`, `pip`)
- A Supabase project (free tier)

---

## 1. Supabase Setup

1. Create a project at [supabase.com](https://supabase.com).
2. Apply migrations in order via the Supabase SQL Editor (or `supabase db push`):
   - `supabase/migrations/20261201000000_profiles.sql`
   - `supabase/migrations/20261207000000_profile_display_name.sql`
   - `supabase/migrations/20261208000000_studies.sql`
   - `supabase/migrations/20261209_sprint1_schema.sql` (idempotent; can also be run standalone on a fresh DB)
3. *(Optional)* Upload branded Vyuham email templates from `supabase/templates/*.html` under **Authentication → Email Templates**.
4. *(Optional — Google Sign-In, free)*
   - Create a Web OAuth Client ID in Google Cloud Console with redirect URI `https://<project-ref>.supabase.co/auth/v1/callback`.
   - Enable **Google** in Supabase **Authentication → Providers** and paste the Client ID & Secret.
   - Add `https://<your-frontend-domain>/auth/callback` to Supabase **Authentication → URL Configuration → Redirect URLs**.

---

## 2. Backend Setup (`backend/`)

```bash
cd backend
cp .env.example .env
python3 -m venv .venv && . .venv/bin/activate
pip install -e '.[dev]'
uvicorn app.main:app --reload   # http://localhost:8000/docs
```

### Backend Environment Variables

| Variable | Required | Description |
| --- | --- | --- |
| `SUPABASE_URL` | Yes | `https://<project-ref>.supabase.co` |
| `SUPABASE_JWT_SECRET` | Optional | Legacy HS256 secret (leave empty to verify via JWKS) |
| `SUPABASE_ANON_KEY` | Optional | Enables PostgREST writes/reads using the forwarded user JWT |
| `SUPABASE_SERVICE_ROLE_KEY` | Optional | Reads `linked_accounts.access_token` during backend sync |
| `CORS_ORIGINS` | Yes | Comma-separated allowed browser origins |

---

## 3. Frontend Setup (`frontend/`)

```bash
cd frontend
cp .env.example .env.local
npm install
npm run dev   # http://localhost:3000
```

> The PWA service worker registers only in production builds (`npm run build && npm start`).

### Frontend Environment Variables

| Variable | Required | Description |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Yes | `https://<project-ref>.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Yes | Supabase publishable/anon key |
| `NEXT_PUBLIC_API_URL` | Optional | Leave empty to use same-origin `/api/v1/*` proxy |
| `BACKEND_URL` | Yes (prod) | FastAPI origin used by Next.js `/api/v1/*` rewrite |
| `SUPABASE_SERVICE_ROLE_KEY` | Optional | Enables 1-click standalone Lichess PKCE sign-in and storing `linked_accounts.access_token` |

---

## 4. Linting & Testing

### Backend
```bash
cd backend
. .venv/bin/activate
ruff check .
pytest -v
```

### Frontend
```bash
cd frontend
npm run lint
npm run build
```

---

## 5. Deployment (Vercel)

- **Frontend project:** Root Directory `frontend`, auto-deploys on push to `main`.
- **Backend project:** Root Directory `backend`, auto-deploys on push to `main`.
- **Supabase keep-alive:** `.github/workflows/keepalive.yml` pings Supabase every 3 days (requires repo secrets `SUPABASE_URL` and `SUPABASE_ANON_KEY`).
