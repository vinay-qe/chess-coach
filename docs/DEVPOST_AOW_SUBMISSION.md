# Vyuham Chess — Open Agentic Web Challenge Submission Draft

**Project:** Vyuham Chess Coach (Browser-Native Open Agentic Website)  
**Target Standard:** Worldwide Agentic Web MVP Profile 0.3 (`nsdeploy/v1`)  
**Submission Window:** Nov 12, 2026 – Jan 11, 2027 (16:00 UTC)  
**Live App:** `https://chess-coach-eight-jet.vercel.app`

---

## 1. Delta Added During Nov 12, 2026 – Jan 11, 2027

Building on Vyuham Chess's existing Chessground analysis studio, Stockfish 19 WASM engine, mistake-to-puzzle trainer, and gated SM-2 opening mastery workspace, we added a complete **Open Agentic Web (MVP Profile 0.3)** layer so any visitor or external agent can inspect, discover, and orchestrate Vyuham's chess coaching tools directly in the browser:

1. **Cross-Origin Discovery & Headers (`Task AOW-1`)**
   - `frontend/next.config.ts`: `async headers()` serves `Access-Control-Allow-Origin: *`, `GET, OPTIONS`, and explicit UTF-8 JSON/JS `Content-Type` headers across `/agent-manifest.json`, `/vyuham_coach.network.json`, `/links.json`, `/agent-mcp.json`, `/.well-known/:path*`, `/site-actions.js`, `/runtime/:path*`, and `/bridge/:path*`.
   - `frontend/src/proxy.ts`: Excludes all public AOW endpoints from Supabase auth redirects.
   - `frontend/src/app/layout.tsx`: Publishes `<link rel="agent-manifest" href="/agent-manifest.json" />` for autodiscovery.
2. **Declarative 4-Agent Neuro SAN Network & Browser Runtime (`Task AOW-2`)**
   - `/agent-manifest.json` (`spec_version: "0.3"`, `deployment.mode: "static"`, `deployment.direct_byok: true`, default **Mozilla Otari** router `https://api.otari.ai/api/v1` with EU endpoint and `alibaba/qwen3.8-flash`).
   - `/vyuham_coach.network.json` with 4 reachable agents: `coach_front_man`, `tactical_auditor`, `repertoire_drillmaster`, and `prep_scout`, grounded strictly in 6 declared `website_*` site actions and `"Top Lines"` terminology.
   - `/.well-known/nsdeploy.json` and `/links.json` discovery exports.
   - `/runtime/runtime.js` — zero-dependency ES2022 runner with fail-closed schema validation, cycle/depth bounds, `sly_data` secret stripping, BYOK key redaction, user confirmation gating on writes, Guest Demo deterministic routing, and direct browser BYOK tool-calling.
3. **Site Actions Bridge with Token Scrubbing & Spoiler Guard (`Task AOW-3`)**
   - `/site-actions.js` exposes all 6 tools on `window.__VYUHUM_SITE_ACTIONS__`:
     - **Read tools:** `website_evaluate_fen`, `website_get_mistake_queue`, `website_get_repertoire_line`, `website_scout_profile`.
     - **Write tools (user-confirmed):** `website_load_study_fen`, `website_record_drill_result`.
   - Client adapter bridge (`frontend/src/lib/aow/siteActionsBridge.ts`) connects those tools directly to Stockfish 19 WASM, the live mistake queue (stripping `bestMove*` fields on unsolved puzzles so agents cannot spoil answers), canonical repertoire store, CORS-enabled public Lichess / Chess.com profiles, Studio handoff, and SM-2 drill review storage.
   - Every response passes through `stripPrivateTokens()` to remove secret keys, JWT literals, `lip_` tokens, and `Bearer` headers.
4. **BYOK / Mozilla Otari Settings Drawer & Guest Demo Mode (`Task AOW-4`)**
   - `AgentSettingsDrawer.tsx`: Supports **Mozilla Otari (Global — default)**, **Mozilla Otari (EU)**, OpenRouter, OpenAI, and Anthropic. Keys persist strictly in browser `localStorage` (`vyuham.aow.byok.v1`).
   - `AgentDrawer.tsx`: Accessible from the top nav bar (`Agent` button) and directly from `/login` (`Open AI Agent Coach`). Includes 1-click deterministic demo tool chips, inline write-confirmation cards (`Confirm Action` / `Cancel`), expandable multi-agent trace inspection, and links to live manifests.
   - **Guest Demo Mode:** `/login` includes **Launch Guest Demo** (`?demo=1` cookie flow opening `/studio?demo=1` with zero login and zero API key required), while keeping all account hubs and `/api/v1/*` backend routes strictly auth-gated.
5. **Automated BYOK Security & Conformance Suite (`Task AOW-5`)**
   - `backend/tests/security/test_byok_key_isolation.py` verifies FastAPI rejects synthetic BYOK keys as auth (`401`/`403`), never logs BYOK headers, never references BYOK storage or LLM router URLs in backend/Supabase code, and confirms zero secrets in `frontend/public/*`.
   - `frontend/__tests__/aow/aow_conformance.test.ts` verifies manifest/network validity, CORS headers, proxy exclusions, 1-to-1 action catalog match, token stripping, spoiler guard, write confirmation gating, and spy-fetch proof that BYOK keys are sent **only** to the selected LLM router.

---

## 2. Published MVP Profile 0.3 Artifacts

| Endpoint | Content-Type | CORS | Purpose |
| :--- | :--- | :--- | :--- |
| `/agent-manifest.json` | `application/json; charset=utf-8` | `*` | MVP Profile 0.3 manifest, router config, peer policy, action list |
| `/vyuham_coach.network.json` | `application/json; charset=utf-8` | `*` | 4-agent Neuro SAN coaching network & 6 toolbox definitions |
| `/.well-known/nsdeploy.json` | `application/json; charset=utf-8` | `*` | `nsdeploy/v1` autodiscovery index |
| `/links.json` | `application/json; charset=utf-8` | `*` | Network linking export |
| `/runtime/runtime.js` | `application/javascript; charset=utf-8` | `*` | Zero-dependency browser runner & validators |
| `/site-actions.js` | `application/javascript; charset=utf-8` | `*` | 6 coaching tools with token scrubbing & spoiler guard |

---

## 3. Judge Walkthrough (60 Seconds, Zero Key)

1. Open the live site (`/login`).
2. Click **Launch Guest Demo** (opens `/studio?demo=1` with no login and no API key).
3. Click **Agent** in the top navigation bar to open **Vyuham Agent Coach**.
4. Click **Evaluate Position (Stockfish)** to run Stockfish 19 WASM locally inside your browser and inspect the trace (`coach_front_man → tactical_auditor → website_evaluate_fen`).
5. Click **Stage Position (Confirm Write)** to see the browser-owned confirmation dialog — click **Cancel** (no state changes), then trigger again and click **Confirm Action**.
6. Click the gear icon (**BYOK & Mozilla Otari Settings**) to verify keys stay in browser `localStorage` and optionally connect your own **Mozilla Otari** key to switch from **Guest Demo** to **BYOK · Otari** live tool-calling.

---

## 4. Under-2:00 YouTube Demo Video Script (Target: 1:50, Own Voice)

- **0:00 – 0:15 | Hook & Problem (Screen: `/login`)**  
  "Chess players juggle engines, puzzle queues, opening books, and scouting tabs. With Vyuham Chess, we turned a full coaching platform into a browser-native **Open Agentic Website** targeting **MVP Profile 0.3** — so your own agent runs locally with zero server-side key storage."
- **0:15 – 0:30 | Zero-Login Guest Demo & Discovery (Screen: Click `Launch Guest Demo` → `/studio?demo=1`)**  
  "No login, no API key required. From the login screen I click **Launch Guest Demo**, which opens Analysis Studio with our live viewport-locked board, Stockfish 19 WASM, and `agent-manifest.json` served cross-origin with wildcard CORS."
- **0:30 – 0:55 | Deterministic Tools & Trace (Screen: Open `Agent` drawer → click `Evaluate Position (Stockfish)`)**  
  "I open **Vyuham Agent Coach**. Here are our 4 Neuro SAN agents: `coach_front_man`, `tactical_auditor`, `repertoire_drillmaster`, and `prep_scout`. Running **Evaluate Position** dispatches straight to local Stockfish 19 WASM through `/site-actions.js` — and expanding the trace shows every delegation and tool call."
- **0:55 – 1:15 | Confirmation-Gated Write Safety (Screen: Click `Stage Position (Confirm Write)` → Cancel → Confirm)**  
  "Read tools run instantly, and unsolved mistakes strip the engine's best move so the agent never spoils a puzzle. Write actions like staging a study position require explicit human confirmation — cancelling leaves the board untouched."
- **1:15 – 1:40 | Live Mozilla Otari BYOK Run (Screen: Gear icon → Mozilla Otari Global → Save Key → send live prompt)**  
  "Next I open **AI Model & BYOK Settings**. **Mozilla Otari** is our default router, with EU, OpenRouter, OpenAI, and Anthropic options. Keys live strictly in browser `localStorage`. After saving my Otari key, the badge flips to **BYOK · Otari**, and a live prompt sends tool calls straight from the browser to Otari — never through FastAPI or Supabase."
- **1:40 – 1:50 | Automated Proof & Close (Screen: Terminal showing `pytest` + `npm test` green, manifest link)**  
  "Our automated security and conformance suites prove keys never hit our backend or logs, and all six MVP Profile 0.3 endpoints pass live CORS checks. Thanks for watching!"

---

## 5. Security & Verification Checklist

- `npx tsc --noEmit && npm run lint && npm test && npm run build`: green
- `backend/.venv/bin/pytest backend/tests/ -q`: includes Task 0.3 RLS/OWASP + Task AOW-5 BYOK key isolation suite
- Zero secrets or server keys in `frontend/public/*` or `.next/static/*`
- Live CORS (`Access-Control-Allow-Origin: *`) verified on all 6 published endpoints
