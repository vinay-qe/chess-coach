"use client";

import { createClient } from "@/lib/supabase/client";
import type {
  CoachAccessScope,
  CoachConsentRecord,
  CoachConsentStatus,
} from "@/lib/settings/accountSettings";
import type {
  CoachDrillAssignment,
  CoachHeatmapScores,
  CoachOpeningGateProgress,
  CoachRosterStudent,
  CoachSyncedGameRow,
} from "./coachWorkspace";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(value: string | null | undefined): value is string {
  return Boolean(value && UUID_RE.test(value.trim()));
}

function mapCloudStatusToLocal(
  status: string | null | undefined,
): CoachConsentStatus {
  const lowered = (status ?? "").toLowerCase();
  if (lowered === "active" || lowered === "approved") return "approved";
  if (lowered === "revoked") return "revoked";
  return "pending";
}

function mapLocalStatusToCloud(
  status: CoachConsentStatus,
): "active" | "pending" | "revoked" {
  if (status === "approved") return "active";
  if (status === "revoked") return "revoked";
  return "pending";
}

interface ConsentDbRow {
  id: string;
  student_user_id: string;
  coach_user_id: string | null;
  coach_email: string;
  coach_name: string;
  student_display_name: string | null;
  scope: string;
  status: string;
  updated_at: string;
}

export async function fetchPlayerCoachConsentsFromCloud(
  studentUserId: string,
): Promise<CoachConsentRecord[] | null> {
  if (!isUuid(studentUserId)) return null;
  try {
    const supabase = createClient();
    const { data, error } = await supabase
      .from("coach_student_consents")
      .select(
        "id, student_user_id, coach_user_id, coach_email, coach_name, student_display_name, scope, status, updated_at",
      )
      .eq("student_user_id", studentUserId)
      .order("updated_at", { ascending: false });

    if (error || !Array.isArray(data)) return null;
    return (data as ConsentDbRow[]).map((row) => ({
      id: row.id,
      coachUserId: row.coach_user_id,
      name: row.coach_name,
      email: row.coach_email,
      scope: row.scope === "games_only" ? "games_only" : "full",
      status: mapCloudStatusToLocal(row.status),
      updatedAt: row.updated_at || new Date().toISOString(),
    }));
  } catch {
    return null;
  }
}

export async function upsertPlayerCoachConsentInCloud(params: {
  studentUserId: string;
  studentDisplayName?: string | null;
  coachUserId?: string | null;
  coachName: string;
  coachEmail: string;
  scope: CoachAccessScope;
  status: CoachConsentStatus;
}): Promise<{ ok: boolean; record?: CoachConsentRecord; error?: string }> {
  if (!isUuid(params.studentUserId)) {
    return { ok: false, error: "Not signed in" };
  }
  try {
    const supabase = createClient();
    const cloudStatus = mapLocalStatusToCloud(params.status);
    const nowIso = new Date().toISOString();
    const cleanEmail = params.coachEmail.trim().toLowerCase();
    const payload: Record<string, unknown> = {
      student_user_id: params.studentUserId,
      coach_email: cleanEmail,
      coach_name: params.coachName.trim() || "Coach",
      student_display_name: params.studentDisplayName?.trim() || null,
      scope: params.scope,
      status: cloudStatus,
      updated_at: nowIso,
    };
    if (isUuid(params.coachUserId)) {
      payload.coach_user_id = params.coachUserId.trim();
    }
    if (cloudStatus === "active") {
      payload.consented_at = nowIso;
      payload.revoked_at = null;
    } else if (cloudStatus === "revoked") {
      payload.revoked_at = nowIso;
    }

    const { data, error } = await supabase
      .from("coach_student_consents")
      .upsert(payload, { onConflict: "student_user_id,coach_email" })
      .select(
        "id, student_user_id, coach_user_id, coach_email, coach_name, student_display_name, scope, status, updated_at",
      )
      .single();

    if (error || !data) {
      return { ok: false, error: error?.message ?? "Failed to save consent" };
    }
    const row = data as ConsentDbRow;
    return {
      ok: true,
      record: {
        id: row.id,
        coachUserId: row.coach_user_id,
        name: row.coach_name,
        email: row.coach_email,
        scope: row.scope === "games_only" ? "games_only" : "full",
        status: mapCloudStatusToLocal(row.status),
        updatedAt: row.updated_at || nowIso,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Network error",
    };
  }
}

export async function deletePlayerCoachConsentInCloud(
  studentUserId: string,
  coachEmail: string,
): Promise<boolean> {
  if (!isUuid(studentUserId) || !coachEmail.trim()) return false;
  try {
    const supabase = createClient();
    const { error } = await supabase
      .from("coach_student_consents")
      .delete()
      .eq("student_user_id", studentUserId)
      .eq("coach_email", coachEmail.trim().toLowerCase());
    return !error;
  } catch {
    return false;
  }
}

function deriveHeatmapFromMistakes(
  mistakes: Array<{
    phase?: string | null;
    tactical_motif?: string | null;
    cognitive_mode?: string | null;
    solved?: boolean | null;
  }>,
): CoachHeatmapScores | null {
  if (mistakes.length === 0) return null;
  const total = mistakes.length;
  const countMatch = (predicate: (m: (typeof mistakes)[number]) => boolean) =>
    Math.min(
      100,
      Math.round((mistakes.filter(predicate).length / total) * 100),
    );
  return {
    openingBlunders: countMatch((m) => (m.phase ?? "").toLowerCase() === "opening"),
    middlegamePins: countMatch(
      (m) =>
        (m.phase ?? "").toLowerCase() === "middlegame" ||
        (m.tactical_motif ?? "").toLowerCase().includes("pin"),
    ),
    endgameKingActivity: countMatch(
      (m) => (m.phase ?? "").toLowerCase() === "endgame",
    ),
    calculationCutoffs: countMatch((m) =>
      (m.cognitive_mode ?? "").toLowerCase().includes("cutoff"),
    ),
    timePressure: countMatch((m) =>
      (m.cognitive_mode ?? "").toLowerCase().includes("time"),
    ),
  };
}

export async function fetchCoachRosterFromCloud(
  coachUserId: string,
  coachEmail?: string | null,
): Promise<CoachRosterStudent[] | null> {
  if (!isUuid(coachUserId)) return null;
  try {
    const supabase = createClient();
    const cleanEmail = (coachEmail ?? "").trim().toLowerCase();
    const query = supabase
      .from("coach_student_consents")
      .select(
        "id, student_user_id, coach_user_id, coach_email, coach_name, student_display_name, scope, status, updated_at",
      )
      .order("updated_at", { ascending: false });

    const { data: consentRows, error } = cleanEmail
      ? await query.or(
          `coach_user_id.eq.${coachUserId},coach_email.ilike.${cleanEmail}`,
        )
      : await query.eq("coach_user_id", coachUserId);

    if (error || !Array.isArray(consentRows)) return null;

    const students: CoachRosterStudent[] = [];
    for (const raw of consentRows as ConsentDbRow[]) {
      const normalizedStatus =
        raw.status === "active"
          ? "active"
          : raw.status === "revoked"
            ? "revoked"
            : "pending";
      const scope = raw.scope === "games_only" ? "games_only" : "full";
      const studentName = raw.student_display_name?.trim() || "Student";

      if (normalizedStatus !== "active") {
        students.push({
          id: raw.student_user_id,
          name: studentName,
          consentStatus: normalizedStatus,
          consentScope: scope,
          ratings: null,
          otbGamesCount: 0,
          onlineGamesCount: 0,
          compliance: null,
          heatmap: null,
          weaknesses: [],
          mistakeQueueSummary: null,
          openingGates: [],
          recentGames: [],
        });
        continue;
      }

      const { data: gameRows } = await supabase
        .from("games")
        .select(
          "id, source, white_player, black_player, player_color, result, eco_code, opening_name, played_at, created_at",
        )
        .eq("user_id", raw.student_user_id)
        .order("played_at", { ascending: false })
        .limit(50);

      const games = Array.isArray(gameRows) ? gameRows : [];
      const otbGamesCount = games.filter(
        (g) => g.source === "otb_ocr" || g.source === "pgn_import",
      ).length;
      const onlineGamesCount = games.filter(
        (g) => g.source === "lichess" || g.source === "chesscom",
      ).length;
      const recentGames: CoachSyncedGameRow[] = games.slice(0, 20).map((g) => ({
        id: String(g.id),
        date: String(g.played_at ?? g.created_at ?? "").slice(0, 10) || "—",
        opponent:
          g.player_color === "white"
            ? String(g.black_player ?? "Opponent")
            : String(g.white_player ?? "Opponent"),
        result: String(g.result ?? "*"),
        eco: g.eco_code ?? undefined,
        opening: g.opening_name ?? undefined,
        source:
          g.source === "otb_ocr"
            ? "OTB"
            : g.source === "lichess"
              ? "Lichess"
              : g.source === "chesscom"
                ? "Chess.com"
                : "PGN",
      }));

      if (scope === "games_only") {
        students.push({
          id: raw.student_user_id,
          name: studentName,
          consentStatus: "active",
          consentScope: "games_only",
          ratings: null,
          otbGamesCount,
          onlineGamesCount,
          compliance: null,
          heatmap: null,
          weaknesses: [],
          mistakeQueueSummary: null,
          openingGates: [],
          recentGames,
        });
        continue;
      }

      const [{ data: mistakeRows }, { data: nodeRows }] = await Promise.all([
        supabase
          .from("mistakes")
          .select("severity, phase, tactical_motif, cognitive_mode, solved")
          .eq("user_id", raw.student_user_id),
        supabase
          .from("opening_nodes")
          .select("eco_code, opening_name, color, ply, mastery_pct, verified_game_id")
          .eq("user_id", raw.student_user_id)
          .limit(200),
      ]);

      const mistakes = Array.isArray(mistakeRows) ? mistakeRows : [];
      const solvedCount = mistakes.filter((m) => m.solved === true).length;
      const dueMistakes = mistakes.filter((m) => m.solved !== true);
      const blunders = dueMistakes.filter((m) => m.severity === "blunder").length;
      const mistakeCount = dueMistakes.filter(
        (m) => m.severity === "mistake",
      ).length;
      const inaccuracies = dueMistakes.filter(
        (m) => m.severity === "inaccuracy",
      ).length;

      const nodes = Array.isArray(nodeRows) ? nodeRows : [];
      const gateMap = new Map<string, CoachOpeningGateProgress>();
      for (const n of nodes) {
        if (!n.eco_code) continue;
        const color = n.color === "black" ? "black" : "white";
        const key = `${n.eco_code}:${color}`;
        const mastery = Math.round(Number(n.mastery_pct ?? 0));
        const existing = gateMap.get(key);
        const gate = Number(n.ply ?? 0) >= 12 ? 3 : Number(n.ply ?? 0) >= 8 ? 2 : 1;
        if (!existing || mastery > existing.masteryPct) {
          gateMap.set(key, {
            eco: String(n.eco_code),
            name: String(n.opening_name ?? n.eco_code),
            color,
            gate,
            masteryPct: mastery,
            cleanGames: n.verified_game_id ? 1 : 0,
          });
        }
      }

      const compliancePct =
        mistakes.length > 0
          ? Math.round((solvedCount / mistakes.length) * 100)
          : null;

      students.push({
        id: raw.student_user_id,
        name: studentName,
        consentStatus: "active",
        consentScope: "full",
        ratings: null,
        otbGamesCount,
        onlineGamesCount,
        compliance:
          mistakes.length > 0 || nodes.length > 0
            ? {
                weeklyDrillsCompleted: solvedCount,
                weeklyDrillsTarget: Math.max(solvedCount + dueMistakes.length, 0),
                compliancePct,
                sm2RecallPct:
                  gateMap.size > 0
                    ? Math.round(
                        Array.from(gateMap.values()).reduce(
                          (s, g) => s + g.masteryPct,
                          0,
                        ) / gateMap.size,
                      )
                    : null,
                lastActiveLabel: raw.updated_at.slice(0, 10),
                streakDays: 0,
              }
            : null,
        heatmap: deriveHeatmapFromMistakes(mistakes),
        weaknesses: [],
        mistakeQueueSummary: {
          totalDue: dueMistakes.length,
          blunders,
          mistakes: mistakeCount,
          inaccuracies,
          solvedCount,
        },
        openingGates: Array.from(gateMap.values()),
        recentGames,
      });
    }

    return students;
  } catch {
    return null;
  }
}

export async function insertCoachDrillAssignmentInCloud(params: {
  coachUserId: string;
  assignment: CoachDrillAssignment;
}): Promise<boolean> {
  if (
    !isUuid(params.coachUserId) ||
    !isUuid(params.assignment.studentId)
  ) {
    return false;
  }
  try {
    const supabase = createClient();
    const { error } = await supabase.from("coach_drill_assignments").insert({
      coach_user_id: params.coachUserId,
      student_user_id: params.assignment.studentId,
      target_motif: params.assignment.targetMotif,
      focus_scope: params.assignment.focusScope,
      volume: params.assignment.volume,
      due_by_tag: params.assignment.dueByTag,
      due_date:
        params.assignment.dueByTag === "custom_date"
          ? params.assignment.customDueDate ?? null
          : null,
      notify_student: params.assignment.notifyStudent,
      status: "assigned",
    });
    return !error;
  } catch {
    return false;
  }
}
