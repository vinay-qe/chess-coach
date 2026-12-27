# Vyuham Chess — Feature Playbook

**Structured Chess Mastery · Executive Feature, Navigation & Workflow Guide**

---

## Overview & Design Language

Vyuham Chess is an offline-first, tournament-focused chess improvement platform designed around a closed diagnostic loop: **Play → Diagnose → Gate → Drill → Scout → Analyze → Repeat**. Every core workflow—Stockfish 19 WASM Top Lines evaluation, opening spaced repetition (SM-2), threat scanning, and opponent dossiers—remains available inside low- or zero-connectivity tournament halls via IndexedDB caching and service-worker persistence.

| Design Token | Hex | Role |
| :--- | :--- | :--- |
| **Deep Navy** | `#0F172A` | Primary application canvas & dark-mode backdrop |
| **Slate Navy** | `#1E293B` | Cards, panels, dropdown menus, and modal surfaces |
| **Border Slate** | `#334155` | Subtle structural dividers & interactive chip borders |
| **Royal Amber Gold** | `#F59E0B` | Primary CTAs, active indicators, mastery highlights (`#0F172A` foreground text) |
| **Emerald / Rose** | `#10B981` / `#F87171` | Verified legal / mastered states vs. blunders & illegal flags |

### Demo & Access Model

- **Authenticated Account (Open Beta):** Full access to personal ratings, synced Lichess/Chess.com games, Mistake Queue, Studies, Games Ledger, and cloud backup.
- **Guest Mode (Limited Access):** Visitors entering via *Launch Guest Demo* on `/login` get immediate, zero-signup access to **Analysis Studio**, **Opening Repertoire & Drills**, **Learn & Labs**, **Tournament Prep**, **OTB Import**, and local **Settings**. Personal synced hubs (`Dashboard`, `Mistake Queue`, `Studies`, `Games Ledger`) display lock badges and open a non-destructive **"Sign in to unlock"** prompt without logging the visitor out.

---

## Navigation & Submenu Map

Vyuham Chess centralizes navigation in `VYUHAM_NAV` (`frontend/src/lib/navigation/navConfig.ts`). On desktop (`≥1280px`), every hub with child workflows uses a **split-trigger control**: clicking the hub **label** navigates immediately to the base route, while hovering, clicking the **chevron (`▾`)**, or pressing `ArrowDown` opens the submenu flyout. Same-route submenu switches update query parameters client-side for **0ms transitions**, and all route breadcrumbs derive automatically from `VYUHAM_NAV` + pathname + query string.

On mobile (`390×844`), Vyuham exposes a sticky **5-hub bottom navigation bar** centered on the elevated gold **Scan OTB** button (`/import`), a horizontal quick-hub switcher strip, and a slide-over drawer where every parent menu expands via a **tap-to-expand accordion**—giving exact functional parity with desktop submenus.

### Complete Route & Submenu Reference

| Top-Level Menu | Base Route | Nested Submenu Item | Exact URL / Query | Guest Mode |
| :--- | :--- | :--- | :--- | :--- |
| **Dashboard** | `/dashboard` | *(Single hub view)* | `/dashboard` | Account-only |
| **Opening Repertoire** | `/openings` | Opening Tree & Gates | `/openings` | Allowed |
| **Opening Repertoire** | `/openings` | Pinned Repertoire | `/openings?tab=pinned` | Allowed |
| **Opening Repertoire** | `/openings` | Memory Drills — SM-2 | `/openings?mode=drill` | Allowed |
| **Opening Repertoire** | `/openings` | Sparring Lab — Maia | `/openings?mode=spar` | Allowed |
| **Mistake Queue** | `/mistakes` | Queue & Due Drills | `/mistakes` | Account-only |
| **Mistake Queue** | `/mistakes` | Threat Lab — 6-Step Loop | `/mistakes?mode=threat-lab` | Account-only |
| **Mistake Queue** | `/mistakes` | Endurance 90s | `/mistakes?mode=endurance` | Account-only |
| **Mistake Queue** | `/mistakes` | Blunder DNA & Calibration | `/mistakes?view=dna` | Account-only |
| **Tournament Prep** | `/prep` | Opponent Scout & Watchlist | `/prep` | Allowed |
| **Tournament Prep** | `/prep` | Offline Cache Status | `/prep?view=cache` | Allowed |
| **Studies** | `/studies` | Study Lessons | `/studies` | Account-only |
| **Studies** | `/studies` | Memory Drills | `/studies?mode=drill` | Account-only |
| **Studies** | `/studies` | Pinned Repertoire *(cross-link)* | `/openings?tab=pinned` | Allowed |
| **Analysis Studio** | `/studio` | Analysis Studio | `/studio` | Allowed |
| **Analysis Studio** | `/studio` | OTB OCR / PGN Import | `/import` | Allowed |
| **Games Ledger** | `/games` | *(Single hub view)* | `/games` | Account-only |

> **Additional Supporting Hubs:** **Learn & Labs** (`/learn`, `/learn?tab=endgame`, `/learn/vision`) provides the Gate 0 Socratic Foundation Track, Endgame Conversion Lab, and Board-Vision Lab; **Account & Settings** (`/settings`) manages player profile, linked Lichess/Chess.com handles, and Bring-Your-Own-Key (BYOK) agent configuration.

### Desktop Split-Trigger Flyout

- **Parent Menu:** `Mistakes (7)` (`nav-chevron-mistakes` → `nav-submenu-mistakes`)
- **Viewport:** `1440×900` Desktop
- **Behavior:** Label click opens `/mistakes`; chevron click, pointer hover, or keyboard `Enter` / `Space` / `ArrowDown` pins the flyout open with full keyboard traversal (`ArrowUp`/`ArrowDown`/`Escape`). Background idle prefetching warms allowed routes for instant switching.

![Desktop Split-Trigger Submenu Open](./images/11_desktop_submenu_open.png)

### Mobile Drawer Accordion Parity

- **Parent Menu:** Mobile `More sections` Drawer → `Mistake Queue (7)` (`mobile-accordion-mistakes`)
- **Viewport:** `390×844` Mobile
- **Behavior:** Every desktop dropdown group maps 1-to-1 to a tap-to-expand accordion row with `44px` touch targets, item descriptions, live due badges, and quick access to **Account & Settings** and **Sign Out** (or **Sign In / Create Account** in Guest Mode).

![Mobile Drawer Accordion Expanded](./images/12_mobile_drawer_accordion.png)

---

## Feature-by-Feature Playbook

### 1. Executive Dashboard

- **Parent Menu / Submenu:** `Dashboard`
- **Exact URL:** `/dashboard`
- **Purpose & Player Problem Solved:** Eliminates analysis paralysis by distilling OTB and online games into one concise morning briefing: current rating trend, strongest and weakest phases, highest-risk tactical blind spot, today's 3 highest-leverage actions, and cached upcoming-round opponents.
- **Step-by-Step Workflow:**
  1. Inspect the top **KPI Strip** (FIDE/CFC OTB rating, Internal TPR, Lichess/Chess.com rating deltas, blunder rate per game, and flagged mistake count).
  2. Filter **Player Strengths, Weaknesses & Focus Areas** between `All Games`, `OTB Games`, and `Online`.
  3. Launch one of **Today's 3 Focus Actions** (`Practice Set →`, `Start Drill →`, or `Open Scout →`).
  4. Review **Phase Accuracy & Time Pressure**, the **Tactical Blind-Spot Radar**, and the **Offline Watchlist** cards before opening a board.
- **Key Mechanics:** Unified local cache memoization keeps back-navigation to `/dashboard` fast (~220ms). All counters (`7 Flagged`, `7 unresolved drills`) bind directly to the same mistake-queue store used on `/mistakes`.

![Executive Dashboard](./images/01_dashboard.png)

---

### 2. Opening Repertoire — Opening Tree & Gates

- **Parent Menu / Submenu:** `Opening Repertoire` → `Opening Tree & Gates`
- **Exact URL:** `/openings`
- **Purpose & Player Problem Solved:** Replaces rote memorizing of 25-move engine trees with structured, progressive mastery gates seeded strictly from your **Lichess Studies** and verified **Master Mainlines**—so raw game blunders never pollute opening drills.
- **Step-by-Step Workflow:**
  1. Filter the left-rail **Gates** list by source (`All`, `Lichess Study`, `Master Mainline`), color (`All`, `White`, `Black`), search text, or `Due` / `Stage` / `Focus`.
  2. Select an opening card (e.g., `B13 · Caro-Kann Defense: Exchange Variation`) to load the interactive board and SM-2 drill status.
  3. Play moves directly against the prompt (*"Opponent played e4 — your move."*) or click **Next Due Line →** to begin spaced repetition.
  4. Use **Spar Your Opening** (`Maia ONNX` levels `1100`, `1500`, `1900`, `2200`) to test human-like replies or jump straight into **Middlegame Plan** or **Analyze in Studio →**.
- **Key Mechanics:** **Tournament Gold Verification Gate** requires **≥ 85% SM-2 drill accuracy** *plus* **≥ 1 verified clean game** (played with no opening blunders) on Gate 1 (plies 1–10) before unlocking **Gate 2 · Variations (plies 11–16)** and **Gate 3+ · Deep Theory (plies 17+)**. SM-2 intervals follow `1d → 6d → round(prev × EF)` with ease factor floored at `1.30`.

![Opening Repertoire — Opening Tree & Gates](./images/02_openings_gates.png)

---

### 3. Pinned Repertoire (Cross-Link from Studies & Openings)

- **Parent Menu / Submenu:** `Opening Repertoire` → `Pinned Repertoire` *(also linked from `Studies` → `Pinned Repertoire`)*
- **Exact URL:** `/openings?tab=pinned`
- **Purpose & Player Problem Solved:** Separates your personally curated **Lichess Study repertoire lines** from generic Master Mainlines so tournament prep stays laser-focused on your chosen weapons.
- **Step-by-Step Workflow:**
  1. Toggle **Pin to Repertoire** on any study in `/studies`.
  2. Open **Pinned Repertoire** from either the `Openings` or `Studies` submenu.
  3. Verify the amber banner count matches your linked study lines (`3`) and drill only those lines, with one-click return via `← Opening Tree`.
- **Key Mechanics:** Strict query-param isolation hides duplicate `Master Mainline` pills and Maia sparring clutter, keeping `Focus (N)` accurately scoped to pinned study lines only.

![Pinned Repertoire Cross-Link](./images/07c_openings_pinned.png)

---

### 4. Mistake Queue & 1:3 Adaptive Motif Ramp

- **Parent Menu / Submenu:** `Mistake Queue` → `Queue & Due Drills`
- **Exact URL:** `/mistakes`
- **Purpose & Player Problem Solved:** Turns past blunders into durable pattern recognition instead of one-off engine checks. Each real blunder is paired with Socratic coaching and 3 reinforcement drills targeting the same motif.
- **Step-by-Step Workflow:**
  1. Select a due blunder from the pinned right-rail **Queue Controller** (or click **Scan** to extract new mistakes client-side with Stockfish 19 WASM).
  2. Read the **Active Error** header (motif badge, severity tier, cognitive failure tag, and `Micro-Fix`) plus the spoiler-free **Socratic Diagnosis · Why It Failed**.
  3. Attempt the best move on the board (or click **Request Hint** for progressive square → target guidance, or **Show Solution** to reveal the green/amber engine arrow and top lines).
  4. Advance through the **1:3 Adaptive Motif Progress** bar (`1. Exact`, `2. Drill 1`, `3. Drill 2`, `4. Drill 3`) and hit **Next Unsolved →**.
- **Key Mechanics:** Viewport-locked 3-column layout eliminates center-rail scrolling at `1366×768`+. **1:3 Adaptive Motif Ramp** uses a deterministic 4-tier fallback (`Your game` exact motif → `Related` motif family → `Practice bank` local bank → explicit unavailable slot; never silently substitutes an unrelated blunder). `Socratic Diagnosis` aligns directly with `activeClassification.mistakeFamily` and never spoils the best move before solving.

![Mistake Queue & 1:3 Adaptive Motif Ramp](./images/03_mistakes_queue.png)

---

### 5. Threat Lab — 6-Step Anti-Hope Chess Loop

- **Parent Menu / Submenu:** `Mistake Queue` → `Threat Lab — 6-Step Loop`
- **Exact URL:** `/mistakes?mode=threat-lab`
- **Purpose & Player Problem Solved:** Breaks impulsive "hope chess" habits by forcing players to scan loose pieces, checks, pins, and opponent threats *before* touching the board.
- **Step-by-Step Workflow:**
  1. Lock your initial instinct in **1A. Lock Your First Instinct (Before Scanning)**.
  2. Run **1B. 10-Second Safety Check** (optional `Start 10s` timer) checking Loose / 0-Defender Pieces, Opponent Checks, Valuable Targets, Pinned/Overloaded pieces, and King Ring Pressure.
  3. Confirm the opponent's key threat in **1C** to unlock Step 2 and step through `2. Cand` → `3. Reply` → `4. Proph` → `5. Check` → `6. Play`.
  4. Use the docked **Queue Drawer (N)** button when you want to jump items without sacrificing board space.
- **Key Mechanics:** Focus shell (`data-layout="focus"`) collapses the 3-column queue rail into a slide-over drawer so the 8×8 board (all 8 ranks unclipped on laptop viewports) and 6-step protocol dominate the screen. Board-vision toggle (**Attackers vs. Defenders**) and **Vision Lab →** link sit directly below the board.

![Threat Lab — 6-Step Loop](./images/04_threat_lab.png)

---

### 6. Blunder DNA & Calibration

- **Parent Menu / Submenu:** `Mistake Queue` → `Blunder DNA & Calibration`
- **Exact URL:** `/mistakes?view=dna`
- **Purpose & Player Problem Solved:** Surfaces recurring failure *patterns* rather than isolated bad moves, showing whether losses stem from King Safety, Hanging Material, 1-Move Tactical Blind Spots, or Opening Time Loss.
- **Step-by-Step Workflow:**
  1. Filter mistakes by **Severity Ladder** (`All`, `Small Slip`, `Strategic Mistake`, `Clear Blunder`, `Decisive Collapse`), **Source** (`All Sources`, `Online`, `Studies`), and **Color** (`Both`, `White`, `Black`).
  2. Review each family card's count, share percentage, dominant severity badge, and actionable **Micro-Fix**.
  3. Check the top-right **Hope Chess Split** (`Trap-Based` vs. `Overpressing`) and expand zero-count families via **Show all 9** if desired.
  4. Click **Drill Family →** on any card to return to `/mistakes` pre-filtered to that root cause.
- **Key Mechanics:** Full-width matrix shell (`data-layout="matrix"`) replaces the chess board with the **9-family root-cause taxonomy** and hides empty families behind a clean summary strip so real weaknesses stand out immediately.

![Blunder DNA & Calibration](./images/05_blunder_dna.png)

---

### 7. Tournament Prep — Opponent Scout & Watchlist

- **Parent Menu / Submenu:** `Tournament Prep` → `Opponent Scout & Watchlist`
- **Exact URL:** `/prep`
- **Purpose & Player Problem Solved:** Gives tournament players concise, hall-ready preparation against an upcoming pairing without trawling through dozens of raw games or relying on venue Wi-Fi.
- **Step-by-Step Workflow:**
  1. Click **+ Scout Opponent** to look up an opponent by Name/CFC/FIDE ID, Lichess handle, Chess.com handle, or pasted OTB PGN.
  2. Review the **Opponent Dossier** header (rating, games parsed, `19 in Last 30 Days (3× Weighted)`, average ACPL, blunder rate/game, and **30-Day Recent Form**).
  3. Inspect **White Repertoire** (`You play Black`) and **Black Repertoire** (`You play White`) opening frequency tables sorted by recency-weighted share.
  4. Click **⚡ Warm-Up** on any likely line—or **⚡ Practice This Line Now (10 Min)**—to launch a focused pre-round rehearsal in `/openings`.
- **Key Mechanics:** **30-day recency weighting** applies a **3× weight** to games played in the last 30 days so recent opening switches override stale habits. Clicking **Pin Offline** stores the dossier locally in IndexedDB for zero-Wi-Fi access in tournament halls.

![Opponent Scout & Watchlist](./images/06_prep_scout.png)

---

### 8. Tournament Prep — Offline Cache Status

- **Parent Menu / Submenu:** `Tournament Prep` → `Offline Cache Status`
- **Exact URL:** `/prep?view=cache`
- **Purpose & Player Problem Solved:** Lets players verify before leaving for a tournament hall that their scouted dossiers, IndexedDB cache, and client-side engine are genuinely ready offline.
- **Step-by-Step Workflow:**
  1. Open `Prep` → `Offline Cache Status`.
  2. Confirm **Network** state, **Cached Watchlist Dossiers** count, and **Stockfish 19 WASM** readiness in the amber status banner.
  3. Inspect each pinned dossier card on the left (`✓ Ready` age stamp) and click **Return to Scouting** when done.
- **Key Mechanics:** Combines IndexedDB (`vyuham_offline_v1`) status with `localStorage` fallback (`vyuham_scout_watchlist_v1`) so cached dossiers survive browser restarts and spotty venue networks.

![Offline Cache Status](./images/06b_prep_cache.png)

---

### 9. Studies — Study Lessons & Chapter Classifier

- **Parent Menu / Submenu:** `Studies` → `Study Lessons`
- **Exact URL:** `/studies`
- **Purpose & Player Problem Solved:** Keeps personal repertoire studies and annotated game logs cleanly separated, turning Lichess or uploaded PGN chapters into interactive lessons and drillable opening gates.
- **Step-by-Step Workflow:**
  1. Select a study from the compact top toolbar dropdown and switch between chapter pills (`1.`, `2.`, `3.`).
  2. Toggle **`📌 Pinned`** / **`Pin to Repertoire`** to classify the study as canonical repertoire (feeds `/openings?tab=pinned`) or game-review archive only.
  3. Step through the annotated **LESSON LINE** move table using full-width playback controls (`|< < > >|`), board flip (`↑↓`), arrow swatches, and **Clear arrows**.
  4. Click **Analyze in Studio →** to launch the active chapter inside Analysis Studio with full engine evaluation.
- **Key Mechanics:** Slim single-row study toolbar maximizes board height above the fold, hides native horizontal scrollbars on chapter pills with tooltips for truncated titles, and persists PGN `Result` tags and study annotations locally so updates never wipe previously imported studies.

![Studies — Study Lessons](./images/07_studies.png)

---

### 10. Studies — Memory Drills

- **Parent Menu / Submenu:** `Studies` → `Memory Drills`
- **Exact URL:** `/studies?mode=drill`
- **Purpose & Player Problem Solved:** Lets players rehearse an entire study chapter move by move with the evaluation bar hidden, building active recall before a round.
- **Step-by-Step Workflow:**
  1. Open `Studies` → `Memory Drills` (or toggle **Memory Drill** inside `/studies`).
  2. Choose your training side (`Both sides`, `White`, or `Black`).
  3. Play each move from memory, using **Hint**, **Show Move**, **Flip**, or **Restart** below the board as needed.
  4. Track completion via the amber progress bar and **Played So Far** history on the right.
- **Key Mechanics:** Hides engine eval bars during recall, tracks chapter drill stats (`attempts`, `completed`, `streak`, `bestAccuracy`) in `chess_coach_study_drill_v1`, and shares the synchronized board theme with Analysis Studio.

![Studies — Memory Drills](./images/07b_studies_drills.png)

---

### 11. Analysis Studio

- **Parent Menu / Submenu:** `Analysis Studio` → `Analysis Studio`
- **Exact URL:** `/studio`
- **Purpose & Player Problem Solved:** Provides a distraction-free, client-side analysis board combining Stockfish 19 Top Lines evaluation, move classifications, Socratic AI Coach prose, and Maia human-style sparring.
- **Step-by-Step Workflow:**
  1. Open a game from **Games Ledger**, **Studies**, or **Load Library / PGN**, or paste any FEN/PGN into **DIRECT LOAD**.
  2. Step through moves using the full-width transport bar (`|< < > >|`), flip orientation (`↑↓`), or draw colored tactical arrows on the board.
  3. Review per-player **Accuracy %**, move-quality counts (`??`, `?`, `?!`), and flagged moves (`Jump to next error →`).
  4. Toggle **Stockfish 19 — Top Lines** (`Arrow On/Off`, depth readout, and best continuation arrows), read the **AI Coach Explanation** (`BEST LINE`, `Retry Position`, `Show Threat Line`), or switch to **Spar vs. Maia** (`1100–2200`).
- **Key Mechanics:** Viewport-locked 3-column workspace with compact scrollable **Top Lines** rail (`d12`+) and single active orientation badge. **AI Coach Explanation** separates the clean eval badge (`Inaccuracy · -0.6`), concise note, and standalone `BEST LINE` row without duplicate engine-comment boilerplate or opening-name dumps.

![Analysis Studio](./images/08_analysis_studio.png)

---

### 12. OTB OCR / PGN Import *(BYOK Live · Hosted OCR WIP / Pending)*

- **Parent Menu / Submenu:** `Analysis Studio` → `OTB OCR / PGN Import` *(also triggered by `+ Import OTB` top-bar CTA and mobile center `Scan OTB` button)*
- **Exact URL:** `/import`
- **Purpose & Player Problem Solved:** Bridges paper OTB tournament scoresheets into digital Stockfish analysis—even from tournament venues with zero Wi-Fi—while minimizing manual typing.
- **Step-by-Step Workflow:**
  1. Stay on the **OTB Scoresheet** tab (no Federation dropdown required—SAN is universal across CFC/FIDE/USCF) or switch to **Raw PGN or FEN**.
  2. Tap **📷 Capture / Upload Image** to stage the scoresheet photo locally in IndexedDB (**Save Offline** keeps it queued safely).
  3. Click **✨ Auto-Read Moves (Vision OCR)** using your configured Vision-capable BYOK key (`/settings?tab=agent`) to populate player names, result, event, and the move list.
  4. Review the **Green / Amber / Red** inline ply chips:
     - **Green:** Direct legal SAN match — accepted automatically.
     - **Amber:** Auto-repaired OCR shorthand (`0-0` → `O-O`, `dc` → `dxc5`, ambiguous disambiguation) — tap to confirm.
     - **Red:** Illegal move — stops and displays a cropped row strip plus ranked **1-tap legal candidate chips** (e.g., `Nd7` for `Rd7`). Clicking a chip immediately **cascade re-checks** all downstream moves.
  5. Use **Edit raw SAN / PGN** only when manual adjustments are needed, then click **Validate & Open in Studio →**.
- **Key Mechanics & Implementation Status:**
  - **Live now:** Offline IndexedDB photo staging, high-res (`2200px` JPEG) client compression, BYOK Vision OCR header/move extraction, deterministic Green/Amber/Red ply validation, one-tap cascade re-check, and raw PGN/FEN import.
  - **WIP / Pending:** Hosted server-side Vision OCR endpoint (zero-BYOK with daily beta quota) and server-side handwriting row-cropper remain **WIP / Pending** prior to broad public launch.

![OTB OCR & PGN Import](./images/09_import_ocr.png)

---

### 13. Games Ledger

- **Parent Menu / Submenu:** `Games Ledger`
- **Exact URL:** `/games`
- **Purpose & Player Problem Solved:** Unifies every game you have played or studied—Lichess online games, Chess.com imports, Study chapters, and recorded OTB scoresheets—into one searchable archive with clear provenance separation.
- **Step-by-Step Workflow:**
  1. Filter by source pill (`All`, `Online`, `Studies`, `OTB`) or narrow online games by time control (`All Online`, `Rapid`, `Classical`, `Blitz`).
  2. Search by opponent name, ECO code, opening name, or study title.
  3. Verify **Result**, **Players**, **Opening**, and **Date** at a glance (`tabular-nums`).
  4. Click **Analyze →** on any row to hand off the full PGN directly into **Analysis Studio** (`/studio`), or **Delete** local OTB drafts cleanly.
- **Key Mechanics:** Keeps online, study, and OTB game tags strictly separated so tournament results are never distorted by casual blitz games or annotated study lines.

![Games Ledger](./images/10_games_ledger.png)

---

## Verification & Maintenance

- **Screenshot Capture Script:** `scripts/capture_playbook_screenshots.mjs`
  - Uses Playwright at `1440×900` (desktop) and `390×844` (mobile) with dynamic `chess.js` move/FEN generation (zero hardcoded FEN literals).
  - Run against a local production build or custom target via:
    ```bash
    node scripts/capture_playbook_screenshots.mjs
    # Or against a running server:
    PLAYBOOK_BASE_URL=http://127.0.0.1:3000 node scripts/capture_playbook_screenshots.mjs
    ```
- **PDF Export Script:** `scripts/build_playbook_pdf.mjs`
  - Compiles this playbook and base64-embeds all 15 PNGs into a print-ready dark-themed A4 PDF at `docs/playbook/Vyuham_Chess_Playbook.pdf`.
