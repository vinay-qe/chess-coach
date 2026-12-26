"use client";

import { useEffect, useState } from "react";
import {
  ANTI_TRAP_CHECKLIST,
  ANTI_TRAP_SCAN_SECONDS,
  TRAP_ARCHETYPE_META,
  type ModelGameRecord,
  type PersonalTrapRecord,
  type TrapArchetype,
  type WeeklyTrapSelection,
} from "@/lib/chess/trapVault";

interface TrapVaultPanelProps {
  traps: PersonalTrapRecord[];
  personalTrapCount: number;
  weeklySelection: WeeklyTrapSelection;
  modelGames: ModelGameRecord[];
  activeTrapKey: string | null;
  onDrillTrap: (trap: PersonalTrapRecord) => void;
  onAnalyzeTrapInStudio: (trap: PersonalTrapRecord) => void;
  onAnalyzeModelGameInStudio: (game: ModelGameRecord) => void;
}

export function TrapVaultPanel({
  traps,
  personalTrapCount,
  weeklySelection,
  modelGames,
  activeTrapKey,
  onDrillTrap,
  onAnalyzeTrapInStudio,
  onAnalyzeModelGameInStudio,
}: TrapVaultPanelProps) {
  const [scanSecondsLeft, setScanSecondsLeft] = useState(ANTI_TRAP_SCAN_SECONDS);
  const [scanRunning, setScanRunning] = useState(false);
  const [checkedItems, setCheckedItems] = useState<Partial<Record<TrapArchetype, boolean>>>({});
  const [revealedTrapKeys, setRevealedTrapKeys] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!scanRunning) return;
    const timer = window.setInterval(() => {
      setScanSecondsLeft((prev) => {
        if (prev <= 1) {
          setScanRunning(false);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [scanRunning]);

  const checkedCount = ANTI_TRAP_CHECKLIST.filter((item) => checkedItems[item.id]).length;
  const scanComplete = checkedCount === ANTI_TRAP_CHECKLIST.length;

  const activeTrap =
    traps.find((t) => t.trapKey === activeTrapKey) ?? weeklySelection.trap ?? null;

  const handleStartResetScan = () => {
    if (scanRunning) {
      setScanRunning(false);
      return;
    }
    if (scanSecondsLeft === 0) {
      setScanSecondsLeft(ANTI_TRAP_SCAN_SECONDS);
      setCheckedItems({});
    }
    setScanRunning(true);
  };

  const handleResetScan = () => {
    setScanRunning(false);
    setScanSecondsLeft(ANTI_TRAP_SCAN_SECONDS);
    setCheckedItems({});
  };

  return (
    <div
      data-testid="trap-vault-panel"
      className="min-h-0 flex-1 space-y-2.5 overflow-y-auto pr-1.5"
    >
      {/* 1. Weekly SM-2 Trap Slot (max 1/week cadence) */}
      <section
        data-testid="weekly-trap-slot"
        className="rounded-xl border border-[#F59E0B]/40 bg-[#0F172A]/90 p-2.5"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#FBBF24]">
            Weekly Trap Habit · 1 / week
          </span>
          <span
            className={`rounded-full px-1.5 py-px font-mono text-[9px] font-bold tabular-nums ${
              weeklySelection.completedThisWeek
                ? "bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/35"
                : "bg-[#F59E0B]/20 text-[#FBBF24] ring-1 ring-[#F59E0B]/40"
            }`}
          >
            {weeklySelection.completedThisWeek
              ? `Done · Next in ${weeklySelection.daysUntilNext}d`
              : "Due Now"}
          </span>
        </div>

        {weeklySelection.trap ? (
          <div className="mt-1.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="min-w-0 truncate font-semibold text-[#F8FAFC]">
                {weeklySelection.trap.eco} · {weeklySelection.trap.openingName}
              </span>
              <span className="shrink-0 font-mono text-[10px] tabular-nums text-[#94A3B8]">
                M{weeklySelection.trap.moveNumber} · ×{weeklySelection.trap.frequency}
              </span>
            </div>
            <p className="text-[10px] leading-snug text-[#CBD5E1]">
              {weeklySelection.completedThisWeek
                ? "Weekly slot satisfied — calm cadence avoids cramming generic trap books."
                : personalTrapCount > 0
                  ? "Top recurring opening blunder from your own games (moves 1–12)."
                  : "Starter blueprint matched to your openings — sync games to auto-populate personal traps."}
            </p>
            <button
              type="button"
              data-testid="drill-weekly-trap-btn"
              onClick={() => {
                if (weeklySelection.trap) onDrillTrap(weeklySelection.trap);
              }}
              className={`w-full rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition-colors ${
                weeklySelection.completedThisWeek
                  ? "border border-[#334155] bg-[#1E293B] text-[#E2E8F0] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
                  : "bg-[#F59E0B] text-[#0F172A] hover:bg-[#D97706]"
              }`}
            >
              {weeklySelection.completedThisWeek
                ? "Review Weekly Trap Again"
                : "Drill Weekly Trap"}
            </button>
          </div>
        ) : (
          <p className="mt-1.5 text-[11px] text-[#94A3B8]">
            No opening traps queued yet.
          </p>
        )}
      </section>

      {/* 2. 10-Second Anti-Trap Scan */}
      <section
        data-testid="anti-trap-scan"
        className="rounded-xl border border-[#334155] bg-[#0F172A]/85 p-2.5"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className="whitespace-nowrap text-[10px] font-bold uppercase tracking-wider text-[#F8FAFC]">
              10s Anti-Trap Scan
            </h3>
            <p className="text-[10px] tabular-nums text-[#94A3B8]">
              {checkedCount}/{ANTI_TRAP_CHECKLIST.length} checks
              {scanComplete ? " · Clear to move" : ""}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <span
              data-testid="anti-trap-timer"
              className={`rounded-md px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums ${
                scanComplete
                  ? "bg-emerald-500/15 text-emerald-300"
                  : scanSecondsLeft <= 3 && scanRunning
                    ? "bg-rose-500/20 text-rose-200"
                    : "bg-[#1E293B] text-[#FBBF24]"
              }`}
            >
              {scanSecondsLeft}s
            </span>
            <button
              type="button"
              data-testid="anti-trap-start-btn"
              onClick={handleStartResetScan}
              className="rounded-md bg-[#F59E0B] px-2 py-0.5 text-[10px] font-bold text-[#0F172A] hover:bg-[#D97706]"
            >
              {scanRunning ? "Pause" : scanSecondsLeft === 0 ? "Restart" : "Start"}
            </button>
            <button
              type="button"
              onClick={handleResetScan}
              className="rounded-md border border-[#334155] bg-[#1E293B] px-1.5 py-0.5 text-[10px] font-semibold text-[#CBD5E1] hover:text-[#F8FAFC]"
              title="Reset 10-second scan"
            >
              Reset
            </button>
          </div>
        </div>

        <div className="mt-2 space-y-1">
          {ANTI_TRAP_CHECKLIST.map((item) => {
            const checked = Boolean(checkedItems[item.id]);
            const highlighted = activeTrap?.archetype === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={checked}
                onClick={() =>
                  setCheckedItems((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                }
                className={`flex w-full items-start gap-2 rounded-lg border px-2 py-1.5 text-left transition-colors ${
                  checked
                    ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-100"
                    : highlighted
                      ? "border-[#F59E0B]/55 bg-[#F59E0B]/10 text-[#F8FAFC]"
                      : "border-[#334155] bg-[#1E293B]/70 text-[#CBD5E1] hover:border-[#475569]"
                }`}
              >
                <span
                  className={`mt-0.5 inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border text-[9px] font-bold ${
                    checked
                      ? "border-emerald-400 bg-emerald-500 text-[#0F172A]"
                      : "border-[#64748B]"
                  }`}
                >
                  {checked ? "✓" : ""}
                </span>
                <span className="min-w-0">
                  <span className="flex items-center gap-1 text-[10px] font-bold">
                    <span>{item.label}</span>
                    {highlighted && (
                      <span className="rounded bg-[#F59E0B]/25 px-1 text-[9px] font-bold text-[#FBBF24]">
                        Active
                      </span>
                    )}
                  </span>
                  <span className="block text-[10px] leading-tight text-[#94A3B8]">
                    {item.prompt}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* 3. My Trap List */}
      <section data-testid="trap-vault-list" className="space-y-1.5">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <h3 className="text-[10px] font-bold uppercase tracking-wider text-[#94A3B8]">
            My Trap List ({traps.length})
          </h3>
          <span className="text-[10px] tabular-nums text-[#64748B]">
            {personalTrapCount > 0 ? `${personalTrapCount} from games` : "Blueprints"}
          </span>
        </div>

        {traps.map((trap) => {
          const meta = TRAP_ARCHETYPE_META[trap.archetype];
          const isSelected = activeTrapKey === trap.trapKey;
          const revealed = Boolean(revealedTrapKeys[trap.trapKey]);
          return (
            <div
              key={trap.trapKey}
              data-testid={`trap-card-${trap.archetype}`}
              className={`rounded-xl border p-2.5 transition-colors ${
                isSelected
                  ? "border-[#F59E0B] bg-[#F59E0B]/10"
                  : "border-[#334155] bg-[#0F172A]/80 hover:border-[#F59E0B]/45"
              }`}
            >
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex min-w-0 items-center gap-1">
                  <span className="shrink-0 rounded bg-[#1E293B] px-1.5 py-px font-mono text-[9px] font-bold text-[#E2E8F0]">
                    {trap.eco} · M{trap.moveNumber}
                  </span>
                  <span
                    className={`truncate rounded-full border px-1.5 py-px text-[9px] font-bold ${meta.badgeClass}`}
                  >
                    {meta.shortLabel}
                  </span>
                  {trap.isStarterBlueprint && (
                    <span className="shrink-0 rounded bg-[#334155] px-1 py-px text-[9px] font-semibold text-[#CBD5E1]">
                      Blueprint
                    </span>
                  )}
                </div>
                <span className="shrink-0 font-mono text-[10px] font-bold tabular-nums text-[#FBBF24]">
                  ×{trap.frequency}
                </span>
              </div>

              <p className="mt-1 truncate text-[11px] font-bold text-[#F8FAFC]">
                {trap.openingName}
              </p>
              <p className="mt-0.5 text-[10px] leading-snug text-[#CBD5E1]">
                {trap.dangerSignalMissed}
              </p>

              <div className="mt-1.5 flex items-center justify-between gap-1.5 text-[10px]">
                <span className="font-mono text-rose-300">
                  Avoid: <strong>{trap.playedSan}</strong>
                  {trap.cpLoss != null ? ` (-${trap.cpLoss}cp)` : ""}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setRevealedTrapKeys((prev) => ({
                      ...prev,
                      [trap.trapKey]: !prev[trap.trapKey],
                    }))
                  }
                  className="font-semibold text-[#FBBF24] hover:underline"
                >
                  {revealed ? "Hide safe move" : "Peek safe move"}
                </button>
              </div>

              {revealed && (
                <p className="mt-1 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2 py-1 font-mono text-[10px] text-emerald-200">
                  Safe: <strong>{trap.safeCanonicalResponse}</strong>{" "}
                  <span className="text-emerald-300/80">
                    ({trap.safeResponseSource === "repertoire" ? "Repertoire Gate" : trap.safeResponseSource === "top_lines" ? "Top Lines" : "Blueprint"})
                  </span>
                </p>
              )}

              <div className="mt-2 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onDrillTrap(trap)}
                  className="flex-1 rounded-lg bg-[#F59E0B] px-2 py-1 text-[10px] font-bold text-[#0F172A] hover:bg-[#D97706]"
                >
                  Drill on Board
                </button>
                <button
                  type="button"
                  onClick={() => onAnalyzeTrapInStudio(trap)}
                  className="rounded-lg border border-[#334155] bg-[#1E293B] px-2 py-1 text-[10px] font-semibold text-[#E2E8F0] hover:border-[#F59E0B]/60 hover:text-[#FBBF24]"
                >
                  Studio →
                </button>
              </div>
            </div>
          );
        })}
      </section>

      {/* 4. Structure-Linked Model Games */}
      <section data-testid="structure-model-games" className="space-y-1.5 pt-1">
        <div className="flex items-center justify-between gap-2 px-0.5">
          <h3 className="text-[10px] font-bold uppercase tracking-wider text-[#94A3B8]">
            Structure Model Games ({modelGames.length})
          </h3>
          <span className="text-[10px] text-[#64748B]">Matched to Focus</span>
        </div>

        {modelGames.map((game) => (
          <div
            key={game.id}
            data-testid={`model-game-card-${game.id}`}
            className="rounded-xl border border-[#334155] bg-[#0F172A]/80 p-2.5"
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="rounded bg-[#1E293B] px-1.5 py-px font-mono text-[9px] font-bold text-[#FBBF24]">
                {game.eco}
              </span>
              <span className="truncate rounded-full border border-[#334155] bg-[#1E293B] px-2 py-px text-[9px] font-semibold text-[#CBD5E1]">
                {game.structure}
              </span>
            </div>
            <p className="mt-1 text-[11px] font-bold text-[#F8FAFC]">
              {game.title}
            </p>
            <p className="text-[10px] text-[#94A3B8]">
              {game.players} · {game.year}
            </p>
            <p className="mt-1 text-[10px] leading-snug text-[#CBD5E1]">
              {game.planSummary}
            </p>
            <ul className="mt-1.5 space-y-0.5 border-t border-[#334155]/70 pt-1.5 text-[10px] text-[#94A3B8]">
              {game.keyMoments.map((moment, idx) => (
                <li key={idx} className="flex items-start gap-1.5">
                  <span className="mt-1 h-1 w-1 shrink-0 rounded-full bg-[#F59E0B]" />
                  <span>{moment}</span>
                </li>
              ))}
            </ul>
            <button
              type="button"
              data-testid={`analyze-model-game-${game.id}`}
              onClick={() => onAnalyzeModelGameInStudio(game)}
              className="mt-2 w-full rounded-lg border border-[#F59E0B]/45 bg-[#F59E0B]/10 px-2 py-1 text-[10px] font-bold text-[#FBBF24] transition-colors hover:bg-[#F59E0B]/20"
            >
              Analyze in Studio →
            </button>
          </div>
        ))}
      </section>
    </div>
  );
}
