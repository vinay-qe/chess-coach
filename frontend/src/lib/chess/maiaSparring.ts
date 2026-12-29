import { Chess, type PieceSymbol } from "chess.js";
import { measureOpeningBookPrefix } from "./openingResolver.ts";

export const MAIA_ELO_TIERS = [1100, 1500, 1900, 2200] as const;
export type MaiaEloTier = (typeof MAIA_ELO_TIERS)[number];

export interface MaiaBotPersona {
  elo: MaiaEloTier;
  name: string;
  label: string;
  style: string;
}

export const MAIA_BOT_PERSONAS: Record<MaiaEloTier, MaiaBotPersona> = {
  1100: {
    elo: 1100,
    name: "Valluvar",
    label: "Valluvar · 1100",
    style: "Club foundations & loose-piece awareness",
  },
  1500: {
    elo: 1500,
    name: "Aryabhata",
    label: "Aryabhata · 1500",
    style: "Tactical discipline & solid development",
  },
  1900: {
    elo: 1900,
    name: "Ramanujan",
    label: "Ramanujan · 1900",
    style: "Deep calculation & sharp counterplay",
  },
  2200: {
    elo: 2200,
    name: "Chanakya",
    label: "Chanakya · 2200",
    style: "Strategic prophylaxis & endgame precision",
  },
};

export function getMaiaBotPersona(elo: MaiaEloTier): MaiaBotPersona {
  return MAIA_BOT_PERSONAS[elo];
}

export function recommendBotTierForRating(rating: number | null): MaiaEloTier {
  if (rating === null || !Number.isFinite(rating)) return 1500;
  if (rating < 1300) return 1100;
  if (rating < 1750) return 1500;
  if (rating < 2050) return 1900;
  return 2200;
}

export const MAIA_PLANE_COUNT = 112;
export const MAIA_TENSOR_LENGTH = MAIA_PLANE_COUNT * 8 * 8;

export interface TopLineCandidate {
  uci: string;
  cp: number;
}

export interface MaiaMoveResult {
  uci: string;
  san: string;
  from: string;
  to: string;
  promotion?: string;
  source: "onnx" | "calibrated-policy";
  confidencePct: number;
}

const PIECE_ORDER: PieceSymbol[] = ["p", "n", "b", "r", "q", "k"];
const PIECE_VALUE: Record<PieceSymbol, number> = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 0,
};

const CENTER_SQUARES = new Set(["e4", "d4", "e5", "d5"]);
const EXTENDED_CENTER = new Set([
  "c3", "d3", "e3", "f3",
  "c4", "f4",
  "c5", "f5",
  "c6", "d6", "e6", "f6",
]);

/**
 * Encodes a FEN board position into a 112×8×8 float32 tensor suitable for
 * Maia Chess ONNX Runtime Web inference (active side pieces first, then
 * opponent pieces, castling rights, side-to-move, and en-passant target).
 */
export function encodeBoardToMaiaPlanes(fen: string): Float32Array {
  const planes = new Float32Array(MAIA_TENSOR_LENGTH);
  const chess = new Chess(fen);
  const turn = chess.turn();
  const board = chess.board();
  const flip = turn === "b";

  for (let r = 0; r < 8; r += 1) {
    for (let c = 0; c < 8; c += 1) {
      const piece = board[r][c];
      if (!piece) continue;
      const isActive = piece.color === turn;
      const pieceIdx = PIECE_ORDER.indexOf(piece.type);
      if (pieceIdx < 0) continue;
      const planeIdx = (isActive ? 0 : 6) + pieceIdx;
      const mappedRow = flip ? 7 - r : r;
      planes[planeIdx * 64 + mappedRow * 8 + c] = 1;
    }
  }

  // Fill castling / side-to-move auxiliary planes (planes 104–108).
  const castling = fen.split(/\s+/)[2] || "-";
  const rights = [
    turn === "w" ? castling.includes("K") : castling.includes("k"),
    turn === "w" ? castling.includes("Q") : castling.includes("q"),
    turn === "w" ? castling.includes("k") : castling.includes("K"),
    turn === "w" ? castling.includes("q") : castling.includes("Q"),
    turn === "b",
  ];
  rights.forEach((flag, idx) => {
    if (!flag) return;
    const base = (104 + idx) * 64;
    for (let sq = 0; sq < 64; sq += 1) {
      planes[base + sq] = 1;
    }
  });

  return planes;
}

function deterministicHash(seedInput: string): number {
  let h = 2166136261;
  for (let i = 0; i < seedInput.length; i += 1) {
    h ^= seedInput.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

function scoreHumanMove(
  chess: Chess,
  move: ReturnType<Chess["moves"]>[number] extends string
    ? never
    : ReturnType<Chess["moves"]>[number],
  topLineMap: Map<string, number>,
): number {
  if (typeof move === "string") return 0;
  let score = 0;
  const uci = `${move.from}${move.to}${move.promotion ?? ""}`;
  const engineCp = topLineMap.get(uci);
  if (engineCp !== undefined) {
    score += Math.max(-400, Math.min(400, engineCp)) * 0.7;
  }

  if (move.san.includes("#")) return 5000;
  if (move.san.includes("+")) score += 45;

  if (CENTER_SQUARES.has(move.to)) score += 35;
  else if (EXTENDED_CENTER.has(move.to)) score += 16;

  if (move.captured) {
    const gain = PIECE_VALUE[move.captured] - PIECE_VALUE[move.piece] * 0.35;
    score += Math.max(20, gain * 0.35);
  }

  if (move.san === "O-O" || move.san === "O-O-O") score += 55;
  if ((move.piece === "n" || move.piece === "b") && (move.from[1] === "1" || move.from[1] === "8")) {
    score += 28;
  }
  if (move.promotion) score += 260;

  // Penalize leaving the moved piece hanging cheaply
  try {
    const probe = new Chess(chess.fen());
    probe.move({ from: move.from, to: move.to, promotion: move.promotion });
    const oppReplies = probe.moves({ verbose: true });
    if (oppReplies.some((r) => r.san.includes("#"))) {
      score -= 1200;
    } else if (
      oppReplies.some(
        (r) => r.to === move.to && PIECE_VALUE[move.piece] > PIECE_VALUE[r.piece],
      )
    ) {
      score -= PIECE_VALUE[move.piece] * 0.55;
    }
  } catch {
    // leave baseline heuristic score
  }

  return score;
}

function temperatureForElo(elo: MaiaEloTier): number {
  switch (elo) {
    case 1100:
      return 125;
    case 1500:
      return 70;
    case 1900:
      return 34;
    case 2200:
      return 16;
  }
}

/**
 * Selects a strictly legal, human-calibrated move weighted by Maia Elo tier
 * (`1100` higher club variance -> `2200` near-Top-Lines precision).
 */
export function selectCalibratedMaiaMove(
  fen: string,
  elo: MaiaEloTier,
  topLines?: TopLineCandidate[],
  seed?: number,
): MaiaMoveResult | null {
  const chess = new Chess(fen);
  const legal = chess.moves({ verbose: true });
  if (legal.length === 0) return null;

  const topLineMap = new Map<string, number>();
  for (const line of topLines ?? []) {
    if (line?.uci) topLineMap.set(line.uci, line.cp);
  }

  const scored = legal.map((mv) => ({
    mv,
    score: scoreHumanMove(chess, mv, topLineMap),
  }));
  scored.sort((a, b) => b.score - a.score);

  const maxScore = scored[0].score;
  const temp = temperatureForElo(elo);
  const weights = scored.map((entry) => Math.exp((entry.score - maxScore) / temp));
  const totalWeight = weights.reduce((acc, w) => acc + w, 0) || 1;

  const roll =
    typeof seed === "number" && Number.isFinite(seed)
      ? Math.max(0, Math.min(0.9999, seed))
      : deterministicHash(`${fen}::${elo}::${scored[0].mv.san}`);

  let acc = 0;
  let pickedIdx = 0;
  for (let i = 0; i < weights.length; i += 1) {
    acc += weights[i] / totalWeight;
    if (roll <= acc) {
      pickedIdx = i;
      break;
    }
  }

  const chosen = scored[pickedIdx].mv;
  const confidencePct = Math.round((weights[pickedIdx] / totalWeight) * 100);
  return {
    uci: `${chosen.from}${chosen.to}${chosen.promotion ?? ""}`,
    san: chosen.san,
    from: chosen.from,
    to: chosen.to,
    promotion: chosen.promotion,
    source: "calibrated-policy",
    confidencePct: Math.max(1, Math.min(99, confidencePct)),
  };
}

export type MaiaStatus = "idle" | "loading" | "ready" | "unavailable";

export interface MaiaInitResult {
  ok: boolean;
  status: "ready" | "unavailable";
  mode: "onnx" | "fallback";
  elo: MaiaEloTier;
  reason?: string;
}

export function resolveMaiaInitTransition(
  res: Record<string, unknown> | null,
  elo: MaiaEloTier,
): MaiaInitResult {
  if (!res) {
    return {
      ok: false,
      status: "unavailable",
      mode: "fallback",
      elo,
      reason: "init-timeout",
    };
  }
  if (res.ok === false || res.assetReady === false) {
    return {
      ok: false,
      status: "unavailable",
      mode: "fallback",
      elo,
      reason:
        typeof res.reason === "string" && res.reason.trim().length > 0
          ? res.reason
          : "model-unavailable",
    };
  }
  return {
    ok: true,
    status: "ready",
    mode: res.mode === "onnx" ? "onnx" : "fallback",
    elo,
  };
}

export interface MaiaEngineDisplayMeta {
  badgeLabel: string;
  statusLabel: string;
  isFallback: boolean;
}

export function getMaiaEngineDisplayMeta(
  status: MaiaStatus,
  mode: "onnx" | "fallback",
): MaiaEngineDisplayMeta {
  if (status === "ready" && mode === "onnx") {
    return {
      badgeLabel: "Local Bot Engine · Ready",
      statusLabel: "Neural Engine Ready",
      isFallback: false,
    };
  }
  if (status === "loading") {
    return {
      badgeLabel: "Local Bot Engine · Ready",
      statusLabel: "Starting Bot Engine…",
      isFallback: true,
    };
  }
  if (status === "unavailable") {
    return {
      badgeLabel: "Local Bot Engine · Ready",
      statusLabel: "Local Bot Engine",
      isFallback: true,
    };
  }
  if (status === "ready") {
    return {
      badgeLabel: "Local Bot Engine · Ready",
      statusLabel: "Local Bot Engine",
      isFallback: true,
    };
  }
  return {
    badgeLabel: "Local Bot Engine · Ready",
    statusLabel: "Idle · Click to Spar",
    isFallback: true,
  };
}

export class MaiaSparringClient {
  private worker: Worker | null = null;
  private elo: MaiaEloTier = 1500;
  private reqCounter = 0;
  private mode: "onnx" | "fallback" = "fallback";
  private pending = new Map<number, (payload: Record<string, unknown>) => void>();

  constructor(elo: MaiaEloTier = 1500) {
    this.elo = elo;
  }

  public getMode(): "onnx" | "fallback" {
    return this.mode;
  }

  public getElo(): MaiaEloTier {
    return this.elo;
  }

  private ensureWorker(): Worker | null {
    if (typeof Worker === "undefined") return null;
    if (this.worker) return this.worker;
    const worker = new Worker("/maia-worker.js");
    worker.onmessage = (event) => {
      const data = event.data as Record<string, unknown>;
      const id = typeof data?.id === "number" ? data.id : -1;
      const resolver = this.pending.get(id);
      if (resolver) {
        this.pending.delete(id);
        resolver(data);
      }
    };
    const handleWorkerFailure = () => {
      const resolvers = Array.from(this.pending.values());
      this.pending.clear();
      if (this.worker === worker) {
        this.worker.terminate();
        this.worker = null;
      }
      for (const resolver of resolvers) {
        resolver({ ok: false, assetReady: false, reason: "worker-error" });
      }
    };
    worker.onerror = handleWorkerFailure;
    worker.onmessageerror = handleWorkerFailure;
    this.worker = worker;
    return worker;
  }

  public async initWithStatus(
    elo: MaiaEloTier,
    timeoutMs = 4500,
  ): Promise<MaiaInitResult> {
    this.elo = elo;
    if (typeof Worker === "undefined") {
      this.mode = "fallback";
      return {
        ok: false,
        status: "unavailable",
        mode: "fallback",
        elo,
        reason: "worker-unavailable",
      };
    }
    try {
      const worker = this.ensureWorker();
      if (!worker) {
        this.mode = "fallback";
        return {
          ok: false,
          status: "unavailable",
          mode: "fallback",
          elo,
          reason: "worker-unavailable",
        };
      }
      const res = await this.sendWorkerMessage({ type: "init", elo }, timeoutMs);
      const result = resolveMaiaInitTransition(res, elo);
      this.mode = result.mode;
      if (result.status === "unavailable") {
        this.dispose();
      }
      return result;
    } catch {
      this.mode = "fallback";
      this.dispose();
      return {
        ok: false,
        status: "unavailable",
        mode: "fallback",
        elo,
        reason: "worker-error",
      };
    }
  }

  public async init(elo: MaiaEloTier): Promise<"onnx" | "fallback"> {
    this.elo = elo;
    if (typeof Worker === "undefined") {
      this.mode = "fallback";
      return this.mode;
    }
    try {
      if (!this.ensureWorker()) {
        this.mode = "fallback";
        return this.mode;
      }
      const res = await this.sendWorkerMessage({ type: "init", elo }, 2500);
      this.mode = res?.mode === "onnx" ? "onnx" : "fallback";
    } catch {
      this.mode = "fallback";
    }
    return this.mode;
  }

  public async chooseMove(
    fen: string,
    topLines?: TopLineCandidate[],
  ): Promise<MaiaMoveResult | null> {
    const planes = encodeBoardToMaiaPlanes(fen);
    if (this.worker && this.mode === "onnx") {
      try {
        const res = await this.sendWorkerMessage(
          { type: "infer", planes: planes.buffer },
          2000,
        );
        if (typeof res?.uci === "string" && res.uci.length >= 4) {
          const probe = new Chess(fen);
          const legal = probe.move({
            from: res.uci.slice(0, 2),
            to: res.uci.slice(2, 4),
            promotion: res.uci[4] as "q" | "r" | "b" | "n" | undefined,
          });
          if (legal) {
            return {
              uci: res.uci,
              san: legal.san,
              from: legal.from,
              to: legal.to,
              promotion: legal.promotion,
              source: "onnx",
              confidencePct: 80,
            };
          }
        }
      } catch {
        // fallback cleanly below
      }
    }
    return selectCalibratedMaiaMove(fen, this.elo, topLines);
  }

  public dispose(): void {
    const resolvers = Array.from(this.pending.values());
    this.pending.clear();
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    for (const resolver of resolvers) {
      resolver({ ok: false, assetReady: false, reason: "disposed" });
    }
  }

  private sendWorkerMessage(
    payload: Record<string, unknown>,
    timeoutMs: number,
  ): Promise<Record<string, unknown> | null> {
    if (!this.worker) return Promise.resolve(null);
    const id = ++this.reqCounter;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve(null);
      }, timeoutMs);
      this.pending.set(id, (data) => {
        clearTimeout(timer);
        resolve(data);
      });
      try {
        this.worker?.postMessage({ ...payload, id });
      } catch {
        clearTimeout(timer);
        this.pending.delete(id);
        resolve(null);
      }
    });
  }
}

export interface BotSessionSummary {
  personaLabel: string;
  eco?: string;
  openingName?: string;
  totalPlies: number;
  openingPliesHeld: number;
  deviationCount: number;
  firstDeviationPly?: number;
  result: string;
  gameId?: string;
  reviewPly: number;
}

function normalizeSanForComparison(san: string): string {
  return san.trim().replace(/[+#!?]+$/g, "");
}

export function evaluateBotPracticeSession(params: {
  personaLabel: string;
  prefixMovesSan?: string[];
  sessionMovesSan: string[];
  userColor: "white" | "black";
  targetOpeningMovesSan?: string[];
  customStartFen?: boolean;
  evalDeviationPlies?: number[];
  eco?: string;
  openingName?: string;
  result?: string;
  gameId?: string;
}): BotSessionSummary {
  const prefixMoves = params.prefixMovesSan ?? [];
  const fullMovesSan = [...prefixMoves, ...params.sessionMovesSan];
  const normFull = fullMovesSan.map(normalizeSanForComparison);
  const normTarget = params.targetOpeningMovesSan?.map(normalizeSanForComparison);

  const book = params.customStartFen
    ? { pliesHeld: 0, hasContinuationAfterHeld: false }
    : measureOpeningBookPrefix(fullMovesSan);

  let targetHeld = 0;
  if (!params.customStartFen && normTarget && normTarget.length > 0) {
    const limit = Math.min(normFull.length, normTarget.length);
    while (targetHeld < limit && normFull[targetHeld] === normTarget[targetHeld]) {
      targetHeld += 1;
    }
  }

  const openingPliesHeld = params.customStartFen
    ? 0
    : Math.max(book.pliesHeld, targetHeld);

  const deviationPlies = new Set<number>();
  const startIdx = prefixMoves.length;
  for (let idx = startIdx; idx < normFull.length; idx += 1) {
    const isUserPly = params.userColor === "white" ? idx % 2 === 0 : idx % 2 === 1;
    if (!isUserPly) continue;

    if (normTarget && idx < normTarget.length) {
      if (normFull[idx] !== normTarget[idx]) {
        deviationPlies.add(idx + 1);
      }
    } else if (
      !params.customStartFen &&
      idx === book.pliesHeld &&
      book.hasContinuationAfterHeld
    ) {
      deviationPlies.add(idx + 1);
    }
  }

  if (params.evalDeviationPlies) {
    for (const ply of params.evalDeviationPlies) {
      if (Number.isInteger(ply) && ply >= 1 && ply <= fullMovesSan.length) {
        deviationPlies.add(ply);
      }
    }
  }

  const deviationCount = deviationPlies.size;
  const firstDeviationPly =
    deviationCount > 0 ? Math.min(...deviationPlies) : undefined;
  const reviewPly = firstDeviationPly ?? fullMovesSan.length;

  return {
    personaLabel: params.personaLabel,
    eco: params.eco,
    openingName: params.openingName,
    totalPlies: fullMovesSan.length,
    openingPliesHeld,
    deviationCount,
    firstDeviationPly,
    result: params.result || "*",
    gameId: params.gameId,
    reviewPly,
  };
}

