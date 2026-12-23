export interface ToolSummary {
  headline: string;
  detail?: string;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function formatEvalScore(score: unknown): string {
  const s = asRecord(score);
  if (!s) return "0.00";
  if (typeof s.mate === "number") {
    return s.mate > 0 ? `+M${Math.abs(s.mate)}` : `-M${Math.abs(s.mate)}`;
  }
  const cp = typeof s.cp === "number" ? s.cp : 0;
  const pawns = cp / 100;
  if (Math.abs(pawns) < 0.005) return "0.00";
  return pawns > 0 ? `+${pawns.toFixed(2)}` : pawns.toFixed(2);
}

/**
 * Produces a concise, human-readable 1–2 line summary for an Open Agentic Web
 * tool response so judges scan clean results before expanding raw JSON.
 */
export function formatToolSummary(
  tool: string | null | undefined,
  payload: unknown,
): ToolSummary {
  const data = asRecord(payload);
  if (!data) {
    return { headline: "Tool completed" };
  }

  if (data.status === "cancelled") {
    if (tool === "website_load_study_fen") {
      return {
        headline: "Write cancelled",
        detail: "Analysis Studio was not modified.",
      };
    }
    if (tool === "website_record_drill_result") {
      return {
        headline: "Write cancelled",
        detail: "SM-2 schedule was not modified.",
      };
    }
    return {
      headline: "Action cancelled",
      detail: typeof data.reason === "string" ? data.reason : "No workspace state changed.",
    };
  }

  if (tool === "website_evaluate_fen") {
    if (data.ok === false) {
      return {
        headline: "Evaluation failed",
        detail: typeof data.reason === "string" ? data.reason : "Unable to evaluate position.",
      };
    }
    const evalText = formatEvalScore(data.score);
    const depth = typeof data.depth === "number" ? data.depth : 0;
    const topLines = Array.isArray(data.topLines) ? data.topLines : [];
    const firstLine = asRecord(topLines[0]);
    const pvSan = Array.isArray(firstLine?.pvSan)
      ? firstLine.pvSan.filter((m): m is string => typeof m === "string")
      : [];
    const bestMove =
      pvSan[0] ??
      (typeof data.bestMoveUci === "string" && data.bestMoveUci ? data.bestMoveUci : "—");
    return {
      headline: `Eval: ${evalText} · Best move: ${bestMove} (depth ${depth})`,
      detail:
        pvSan.length > 0
          ? `Top line: ${pvSan.slice(0, 5).join(" ")} · Stockfish 19 WASM`
          : "Stockfish 19 WASM",
    };
  }

  if (tool === "website_get_mistake_queue") {
    const items = Array.isArray(data.items) ? data.items : [];
    const total = typeof data.total === "number" ? data.total : items.length;
    if (total === 0) {
      return {
        headline: "No unsolved mistakes queued yet.",
        detail: "Sync online games or import a PGN study to generate puzzles.",
      };
    }
    const first = asRecord(items[0]);
    const parts: string[] = [];
    if (first) {
      const opening = [first.eco, first.openingName]
        .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
        .join(" ");
      if (opening) parts.push(opening);
      if (typeof first.playedMove === "string" && first.playedMove) {
        parts.push(
          `played ${first.playedMove}${typeof first.severity === "string" ? ` (${first.severity})` : ""}`,
        );
      }
    }
    return {
      headline: `${total} unsolved ${total === 1 ? "mistake" : "mistakes"} queued (spoiler-protected)`,
      detail: parts.length > 0 ? parts.join(" · ") : "Best moves stay hidden until solved.",
    };
  }

  if (tool === "website_get_repertoire_line") {
    const nodes = Array.isArray(data.nodes) ? data.nodes : [];
    const total = typeof data.total === "number" ? data.total : nodes.length;
    const dueCount = typeof data.dueCount === "number" ? data.dueCount : 0;
    if (total === 0) {
      return {
        headline: "No canonical repertoire lines cached yet.",
        detail: "Pin a study or sync games to build your opening tree.",
      };
    }
    const preview = nodes
      .slice(0, 2)
      .map((n) => asRecord(n))
      .filter((n): n is Record<string, unknown> => n !== null)
      .map((n) => {
        const label = [n.eco, n.name]
          .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
          .join(" ");
        const gate = typeof n.gate === "number" ? `Gate ${n.gate}` : "";
        const pct = typeof n.masteryPct === "number" ? `${n.masteryPct}%` : "";
        const meta = [gate, pct].filter(Boolean).join(" · ");
        return meta ? `${label} (${meta})` : label;
      })
      .filter(Boolean);
    return {
      headline: `${total} repertoire ${total === 1 ? "line" : "lines"} · ${dueCount} due for review`,
      detail: preview.length > 0 ? preview.join(" | ") : undefined,
    };
  }

  if (tool === "website_scout_profile") {
    if (data.ok === false) {
      return {
        headline: "Profile lookup unavailable",
        detail: typeof data.reason === "string" ? data.reason : "Check username and try again.",
      };
    }
    const username = typeof data.username === "string" ? data.username : "unknown";
    const platformLabel = data.platform === "chesscom" ? "Chess.com" : "Lichess";
    const ratings = asRecord(data.ratings);
    const ratingPairs: string[] = [];
    if (ratings) {
      for (const [k, label] of [
        ["rapid", "Rapid"],
        ["blitz", "Blitz"],
        ["classical", "Classical"],
        ["bullet", "Bullet"],
      ] as const) {
        if (typeof ratings[k] === "number") {
          ratingPairs.push(`${label} ${ratings[k]}`);
        }
      }
    }
    const detailParts: string[] = [];
    if (typeof data.gamesPlayed === "number") {
      detailParts.push(`${data.gamesPlayed.toLocaleString()} games`);
    }
    if (typeof data.profileUrl === "string") {
      detailParts.push(data.profileUrl);
    }
    return {
      headline: `@${username} (${platformLabel})${ratingPairs.length > 0 ? ` · ${ratingPairs.slice(0, 3).join(", ")}` : ""}`,
      detail: detailParts.length > 0 ? detailParts.join(" · ") : undefined,
    };
  }

  if (tool === "website_load_study_fen") {
    if (data.staged === true || data.ok === true) {
      const title = typeof data.title === "string" ? data.title : "Study position";
      const orientation = data.orientation === "black" ? "Black" : "White";
      return {
        headline: `Staged "${title}" in Analysis Studio`,
        detail: `Orientation: ${orientation} · Target: /studio`,
      };
    }
    return {
      headline: "Could not stage position",
      detail: typeof data.reason === "string" ? data.reason : undefined,
    };
  }

  if (tool === "website_record_drill_result") {
    if (data.recorded === true) {
      const pct = typeof data.accuracyPct === "number" ? data.accuracyPct : 0;
      const name = typeof data.openingName === "string" ? data.openingName : "opening line";
      const interval = typeof data.nextIntervalDays === "number" ? data.nextIntervalDays : null;
      const ef = typeof data.easeFactor === "number" ? data.easeFactor.toFixed(2) : null;
      const detailParts: string[] = [];
      if (interval !== null) detailParts.push(`Next review in ${interval}d`);
      if (ef !== null) detailParts.push(`EF ${ef}`);
      return {
        headline: `Recorded ${pct}% for ${name}`,
        detail: detailParts.length > 0 ? detailParts.join(" · ") : undefined,
      };
    }
    return {
      headline: "Could not record drill",
      detail: typeof data.reason === "string" ? data.reason : undefined,
    };
  }

  if (typeof data.reason === "string" && data.reason.trim()) {
    return {
      headline: typeof data.status === "string" ? `Status: ${data.status}` : "Action update",
      detail: data.reason,
    };
  }
  return {
    headline: data.ok === false ? "Action failed" : "Tool completed",
    detail: typeof data.status === "string" ? `Status: ${data.status}` : undefined,
  };
}
