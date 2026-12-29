export interface ResolvedOpening {
  eco: string;
  name: string;
  isDetected: boolean;
}

interface OpeningMoveLine {
  eco: string;
  name: string;
  moves: string[];
}

const OPENING_MOVE_LINES: OpeningMoveLine[] = [
  // Italian Game (C50–C55)
  {
    eco: "C50",
    name: "Italian Game: Giuoco Pianissimo",
    moves: ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "c3", "Nf6", "d3"],
  },
  {
    eco: "C50",
    name: "Italian Game: Giuoco Pianissimo",
    moves: ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "d3", "Nf6", "c3"],
  },
  {
    eco: "C50",
    name: "Italian Game: Giuoco Pianissimo",
    moves: ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "d3"],
  },
  {
    eco: "C54",
    name: "Italian Game: Giuoco Piano",
    moves: ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "c3", "Nf6", "d4"],
  },
  {
    eco: "C50",
    name: "Italian Game: Giuoco Piano",
    moves: ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "c3"],
  },
  {
    eco: "C51",
    name: "Italian Game: Evans Gambit",
    moves: ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5", "b4"],
  },
  {
    eco: "C50",
    name: "Italian Game: Giuoco Piano",
    moves: ["e4", "e5", "Nf3", "Nc6", "Bc4", "Bc5"],
  },
  {
    eco: "C55",
    name: "Italian Game: Two Knights Defense",
    moves: ["e4", "e5", "Nf3", "Nc6", "Bc4", "Nf6"],
  },
  {
    eco: "C50",
    name: "Italian Game",
    moves: ["e4", "e5", "Nf3", "Nc6", "Bc4"],
  },

  // Scotch & Four Knights (C44–C49)
  {
    eco: "C45",
    name: "Scotch Game: Classical Variation",
    moves: ["e4", "e5", "Nf3", "Nc6", "d4", "exd4", "Nxd4", "Bc5"],
  },
  {
    eco: "C45",
    name: "Scotch Game: Schmidt Variation",
    moves: ["e4", "e5", "Nf3", "Nc6", "d4", "exd4", "Nxd4", "Nf6"],
  },
  {
    eco: "C45",
    name: "Scotch Game",
    moves: ["e4", "e5", "Nf3", "Nc6", "d4", "exd4", "Nxd4"],
  },
  {
    eco: "C44",
    name: "Scotch Game",
    moves: ["e4", "e5", "Nf3", "Nc6", "d4"],
  },
  {
    eco: "C47",
    name: "Four Knights Game: Scotch Variation",
    moves: ["e4", "e5", "Nf3", "Nc6", "Nc3", "Nf6", "d4"],
  },
  {
    eco: "C48",
    name: "Four Knights Game: Spanish Variation",
    moves: ["e4", "e5", "Nf3", "Nc6", "Nc3", "Nf6", "Bb5"],
  },
  {
    eco: "C49",
    name: "Four Knights Game: Symmetrical Variation",
    moves: ["e4", "e5", "Nf3", "Nc6", "Nc3", "Nf6", "Bb5", "Bb4"],
  },
  {
    eco: "C46",
    name: "Four Knights Game",
    moves: ["e4", "e5", "Nf3", "Nc6", "Nc3", "Nf6"],
  },

  // Ruy Lopez (C60–C78)
  {
    eco: "C78",
    name: "Ruy Lopez: Morphy Defense",
    moves: ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Ba4", "Nf6", "O-O"],
  },
  {
    eco: "C70",
    name: "Ruy Lopez: Morphy Defense",
    moves: ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Ba4"],
  },
  {
    eco: "C68",
    name: "Ruy Lopez: Exchange Variation",
    moves: ["e4", "e5", "Nf3", "Nc6", "Bb5", "a6", "Bxc6"],
  },
  {
    eco: "C65",
    name: "Ruy Lopez: Berlin Defense",
    moves: ["e4", "e5", "Nf3", "Nc6", "Bb5", "Nf6"],
  },
  {
    eco: "C60",
    name: "Ruy Lopez",
    moves: ["e4", "e5", "Nf3", "Nc6", "Bb5"],
  },

  // Other 1.e4 e5
  {
    eco: "C42",
    name: "Petrov's Defense",
    moves: ["e4", "e5", "Nf3", "Nf6"],
  },
  {
    eco: "C41",
    name: "Philidor Defense",
    moves: ["e4", "e5", "Nf3", "d6"],
  },
  {
    eco: "C25",
    name: "Vienna Game",
    moves: ["e4", "e5", "Nc3"],
  },
  {
    eco: "C30",
    name: "King's Gambit",
    moves: ["e4", "e5", "f4"],
  },

  // Caro-Kann Defense (B10–B18)
  {
    eco: "B14",
    name: "Caro-Kann Defense: Panov-Botvinnik Attack",
    moves: ["e4", "c6", "d4", "d5", "exd5", "cxd5", "c4"],
  },
  {
    eco: "B13",
    name: "Caro-Kann Defense: Exchange Variation",
    moves: ["e4", "c6", "d4", "d5", "exd5", "cxd5"],
  },
  {
    eco: "B12",
    name: "Caro-Kann Defense: Advance Variation",
    moves: ["e4", "c6", "d4", "d5", "e5"],
  },
  {
    eco: "B18",
    name: "Caro-Kann Defense: Classical Variation",
    moves: ["e4", "c6", "d4", "d5", "Nc3", "dxe4", "Nxe4", "Bf5"],
  },
  {
    eco: "B12",
    name: "Caro-Kann Defense",
    moves: ["e4", "c6", "d4", "d5"],
  },
  {
    eco: "B10",
    name: "Caro-Kann Defense",
    moves: ["e4", "c6"],
  },

  // French Defense (C00–C15)
  {
    eco: "C01",
    name: "French Defense: Exchange Variation",
    moves: ["e4", "e6", "d4", "d5", "exd5", "exd5"],
  },
  {
    eco: "C02",
    name: "French Defense: Advance Variation",
    moves: ["e4", "e6", "d4", "d5", "e5"],
  },
  {
    eco: "C03",
    name: "French Defense: Tarrasch Variation",
    moves: ["e4", "e6", "d4", "d5", "Nd2"],
  },
  {
    eco: "C15",
    name: "French Defense: Winawer Variation",
    moves: ["e4", "e6", "d4", "d5", "Nc3", "Bb4"],
  },
  {
    eco: "C11",
    name: "French Defense: Classical Variation",
    moves: ["e4", "e6", "d4", "d5", "Nc3", "Nf6"],
  },
  {
    eco: "C00",
    name: "French Defense",
    moves: ["e4", "e6"],
  },

  // Sicilian Defense (B20–B90)
  {
    eco: "B90",
    name: "Sicilian Defense: Najdorf Variation",
    moves: ["e4", "c5", "Nf3", "d6", "d4", "cxd4", "Nxd4", "Nf6", "Nc3", "a6"],
  },
  {
    eco: "B70",
    name: "Sicilian Defense: Dragon Variation",
    moves: ["e4", "c5", "Nf3", "d6", "d4", "cxd4", "Nxd4", "Nf6", "Nc3", "g6"],
  },
  {
    eco: "B50",
    name: "Sicilian Defense: Open",
    moves: ["e4", "c5", "Nf3", "d6", "d4", "cxd4", "Nxd4", "Nf6"],
  },
  {
    eco: "B46",
    name: "Sicilian Defense: Taimanov Variation",
    moves: ["e4", "c5", "Nf3", "e6", "d4", "cxd4", "Nxd4", "Nc6"],
  },
  {
    eco: "B40",
    name: "Sicilian Defense: Kan/Paulsen Complex",
    moves: ["e4", "c5", "Nf3", "e6"],
  },
  {
    eco: "B33",
    name: "Sicilian Defense: Sveshnikov Variation",
    moves: ["e4", "c5", "Nf3", "Nc6", "d4", "cxd4", "Nxd4", "Nf6", "Nc3", "e5"],
  },
  {
    eco: "B32",
    name: "Sicilian Defense: Open",
    moves: ["e4", "c5", "Nf3", "Nc6", "d4", "cxd4", "Nxd4"],
  },
  {
    eco: "B30",
    name: "Sicilian Defense: Rossolimo Variation",
    moves: ["e4", "c5", "Nf3", "Nc6", "Bb5"],
  },
  {
    eco: "B22",
    name: "Sicilian Defense: Alapin Variation",
    moves: ["e4", "c5", "c3"],
  },
  {
    eco: "B23",
    name: "Sicilian Defense: Closed",
    moves: ["e4", "c5", "Nc3"],
  },
  {
    eco: "B20",
    name: "Sicilian Defense",
    moves: ["e4", "c5"],
  },

  // Other 1.e4 defenses
  {
    eco: "B01",
    name: "Scandinavian Defense",
    moves: ["e4", "d5"],
  },
  {
    eco: "B02",
    name: "Alekhine's Defense",
    moves: ["e4", "Nf6"],
  },
  {
    eco: "B07",
    name: "Pirc Defense",
    moves: ["e4", "d6", "d4", "Nf6"],
  },
  {
    eco: "B06",
    name: "Modern Defense",
    moves: ["e4", "g6"],
  },

  // 1.d4 openings (D00–E99)
  {
    eco: "D00",
    name: "London System",
    moves: ["d4", "d5", "Bf4"],
  },
  {
    eco: "D02",
    name: "London System",
    moves: ["d4", "d5", "Nf3", "Nf6", "Bf4"],
  },
  {
    eco: "D02",
    name: "London System",
    moves: ["d4", "Nf6", "Nf3", "d5", "Bf4"],
  },
  {
    eco: "D43",
    name: "Semi-Slav Defense",
    moves: ["d4", "d5", "c4", "c6", "Nf3", "Nf6", "Nc3", "e6"],
  },
  {
    eco: "D10",
    name: "Slav Defense",
    moves: ["d4", "d5", "c4", "c6"],
  },
  {
    eco: "D20",
    name: "Queen's Gambit Accepted",
    moves: ["d4", "d5", "c4", "dxc4"],
  },
  {
    eco: "D35",
    name: "Queen's Gambit Declined: Exchange Variation",
    moves: ["d4", "d5", "c4", "e6", "Nc3", "Nf6", "cxd5"],
  },
  {
    eco: "D37",
    name: "Queen's Gambit Declined",
    moves: ["d4", "d5", "c4", "e6", "Nc3", "Nf6", "Nf3"],
  },
  {
    eco: "D30",
    name: "Queen's Gambit Declined",
    moves: ["d4", "d5", "c4", "e6"],
  },
  {
    eco: "D06",
    name: "Queen's Gambit",
    moves: ["d4", "d5", "c4"],
  },
  {
    eco: "D80",
    name: "Grünfeld Defense",
    moves: ["d4", "Nf6", "c4", "g6", "Nc3", "d5"],
  },
  {
    eco: "E60",
    name: "King's Indian Defense",
    moves: ["d4", "Nf6", "c4", "g6"],
  },
  {
    eco: "E20",
    name: "Nimzo-Indian Defense",
    moves: ["d4", "Nf6", "c4", "e6", "Nc3", "Bb4"],
  },
  {
    eco: "E12",
    name: "Queen's Indian Defense",
    moves: ["d4", "Nf6", "c4", "e6", "Nf3", "b6"],
  },
  {
    eco: "E00",
    name: "Catalan Opening",
    moves: ["d4", "Nf6", "c4", "e6", "g3"],
  },
  {
    eco: "A60",
    name: "Benoni Defense",
    moves: ["d4", "Nf6", "c4", "c5", "d5"],
  },
  {
    eco: "A80",
    name: "Dutch Defense",
    moves: ["d4", "f5"],
  },

  // Flank openings (A04–A20)
  {
    eco: "A20",
    name: "English Opening: Reversed Sicilian",
    moves: ["c4", "e5"],
  },
  {
    eco: "A10",
    name: "English Opening",
    moves: ["c4"],
  },
  {
    eco: "A04",
    name: "Réti Opening",
    moves: ["Nf3"],
  },
];

const ECO_CODE_NAMES: Record<string, string> = {
  A04: "Réti Opening",
  A10: "English Opening",
  A20: "English Opening: Reversed Sicilian",
  A60: "Benoni Defense",
  A80: "Dutch Defense",
  B01: "Scandinavian Defense",
  B02: "Alekhine's Defense",
  B06: "Modern Defense",
  B07: "Pirc Defense",
  B10: "Caro-Kann Defense",
  B12: "Caro-Kann Defense",
  B13: "Caro-Kann Defense: Exchange Variation",
  B14: "Caro-Kann Defense: Panov-Botvinnik Attack",
  B18: "Caro-Kann Defense: Classical Variation",
  B20: "Sicilian Defense",
  B22: "Sicilian Defense: Alapin Variation",
  B23: "Sicilian Defense: Closed",
  B30: "Sicilian Defense: Rossolimo Variation",
  B32: "Sicilian Defense: Open",
  B33: "Sicilian Defense: Sveshnikov Variation",
  B40: "Sicilian Defense",
  B46: "Sicilian Defense: Taimanov Variation",
  B50: "Sicilian Defense",
  B70: "Sicilian Defense: Dragon Variation",
  B90: "Sicilian Defense: Najdorf Variation",
  C00: "French Defense",
  C01: "French Defense: Exchange Variation",
  C02: "French Defense: Advance Variation",
  C03: "French Defense: Tarrasch Variation",
  C11: "French Defense: Classical Variation",
  C15: "French Defense: Winawer Variation",
  C25: "Vienna Game",
  C30: "King's Gambit",
  C41: "Philidor Defense",
  C42: "Petrov's Defense",
  C44: "Scotch Game",
  C45: "Scotch Game",
  C46: "Four Knights Game",
  C47: "Four Knights Game: Scotch Variation",
  C48: "Four Knights Game: Spanish Variation",
  C49: "Four Knights Game: Symmetrical Variation",
  C50: "Italian Game",
  C51: "Italian Game: Evans Gambit",
  C54: "Italian Game: Giuoco Piano",
  C55: "Italian Game: Two Knights Defense",
  C60: "Ruy Lopez",
  C65: "Ruy Lopez: Berlin Defense",
  C68: "Ruy Lopez: Exchange Variation",
  C70: "Ruy Lopez: Morphy Defense",
  C78: "Ruy Lopez: Morphy Defense",
  D00: "London System",
  D02: "Queen's Pawn Game",
  D06: "Queen's Gambit",
  D10: "Slav Defense",
  D20: "Queen's Gambit Accepted",
  D30: "Queen's Gambit Declined",
  D35: "Queen's Gambit Declined: Exchange Variation",
  D37: "Queen's Gambit Declined",
  D43: "Semi-Slav Defense",
  D80: "Grünfeld Defense",
  E00: "Catalan Opening",
  E12: "Queen's Indian Defense",
  E20: "Nimzo-Indian Defense",
  E60: "King's Indian Defense",
};

function normalizeSanToken(token: string): string {
  return token.trim().replace(/[+#!?]+$/g, "");
}

function normalizeEcoCode(eco?: string | null): string {
  if (!eco) return "";
  const cleaned = eco.trim().toUpperCase();
  return /^[A-E]\d{2}$/.test(cleaned) ? cleaned : "";
}

function ecoFamilyFallback(eco: string): string | null {
  if (!/^[A-E]\d{2}$/.test(eco)) return null;
  const letter = eco[0];
  const num = Number.parseInt(eco.slice(1), 10);
  if (letter === "A") {
    if (num <= 3) return "Irregular Opening";
    if (num <= 9) return "Réti / King's Indian Attack";
    if (num <= 39) return "English Opening";
    if (num <= 55) return "Indian Game";
    if (num <= 79) return "Benoni Defense";
    return "Dutch Defense";
  }
  if (letter === "B") {
    if (num === 0) return "King's Pawn Opening";
    if (num === 1) return "Scandinavian Defense";
    if (num <= 5) return "Alekhine's Defense";
    if (num <= 9) return "Pirc / Modern Defense";
    if (num <= 19) return "Caro-Kann Defense";
    return "Sicilian Defense";
  }
  if (letter === "C") {
    if (num <= 19) return "French Defense";
    if (num <= 29) return "Open Game";
    if (num <= 39) return "King's Gambit";
    if (num <= 43) return "King's Knight Opening";
    if (num <= 45) return "Scotch Game";
    if (num <= 49) return "Four Knights Game";
    if (num <= 59) return "Italian Game";
    return "Ruy Lopez";
  }
  if (letter === "D") {
    if (num <= 5) return "Queen's Pawn Game";
    if (num <= 9) return "Queen's Gambit";
    if (num <= 19) return "Slav Defense";
    if (num <= 29) return "Queen's Gambit Accepted";
    if (num <= 49) return "Queen's Gambit Declined";
    if (num <= 69) return "Queen's Gambit Declined";
    return "Grünfeld Defense";
  }
  if (num <= 9) return "Catalan Opening";
  if (num <= 19) return "Queen's Indian Defense";
  if (num <= 59) return "Nimzo-Indian Defense";
  return "King's Indian Defense";
}

export function looksLikeGameOrStudyTitle(text?: string | null): boolean {
  if (!text) return true;
  const trimmed = text.trim();
  if (!trimmed) return true;
  const lower = trimmed.toLowerCase();
  if (
    lower === "?" ||
    lower === "analysis scratchpad" ||
    lower === "custom fen position" ||
    lower === "standard" ||
    lower === "starting position"
  ) {
    return true;
  }
  if (/\bvs\.?\b/i.test(trimmed)) return true;
  if (trimmed.includes(" · ")) return true;
  if (
    /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[/-]\d{1,2}[/-]\d{2,4}/i.test(
      trimmed,
    )
  ) {
    return true;
  }
  if (/\b20\d{2}[./-]\d{1,2}[./-]\d{1,2}\b/.test(trimmed)) return true;
  return false;
}

function findLongestOpeningPrefixMatch(
  movesSan?: string[],
): OpeningMoveLine | null {
  if (!movesSan || movesSan.length === 0) return null;
  const norm = movesSan.map(normalizeSanToken);
  let best: OpeningMoveLine | null = null;
  for (const line of OPENING_MOVE_LINES) {
    if (line.moves.length > norm.length) continue;
    if (best && line.moves.length <= best.moves.length) continue;
    let matches = true;
    for (let i = 0; i < line.moves.length; i++) {
      if (norm[i] !== normalizeSanToken(line.moves[i])) {
        matches = false;
        break;
      }
    }
    if (matches) {
      best = line;
    }
  }
  return best;
}

export function measureOpeningBookPrefix(movesSan?: string[]): {
  pliesHeld: number;
  hasContinuationAfterHeld: boolean;
} {
  if (!movesSan || movesSan.length === 0) {
    return {
      pliesHeld: 0,
      hasContinuationAfterHeld: OPENING_MOVE_LINES.length > 0,
    };
  }
  const norm = movesSan.map(normalizeSanToken);
  let pliesHeld = 0;
  let hasContinuationAfterHeld = false;

  for (const line of OPENING_MOVE_LINES) {
    const limit = Math.min(norm.length, line.moves.length);
    let matched = 0;
    while (matched < limit && norm[matched] === normalizeSanToken(line.moves[matched])) {
      matched += 1;
    }
    if (matched > pliesHeld) {
      pliesHeld = matched;
      hasContinuationAfterHeld = line.moves.length > matched;
    } else if (matched === pliesHeld && line.moves.length > matched) {
      hasContinuationAfterHeld = true;
    }
  }

  return { pliesHeld, hasContinuationAfterHeld };
}

export function resolveOpeningInfo(params: {
  openingName?: string | null;
  eco?: string | null;
  movesSan?: string[];
  customStartFen?: boolean;
}): ResolvedOpening {
  const normalizedEco = normalizeEcoCode(params.eco);
  const prefixMatch = params.customStartFen
    ? null
    : findLongestOpeningPrefixMatch(params.movesSan);
  const validHeaderName = !looksLikeGameOrStudyTitle(params.openingName)
    ? params.openingName!.trim()
    : null;

  if (
    prefixMatch &&
    (!validHeaderName ||
      (prefixMatch.name.includes(":") && !validHeaderName.includes(":")))
  ) {
    return {
      eco: normalizedEco || prefixMatch.eco,
      name: prefixMatch.name,
      isDetected: true,
    };
  }

  if (validHeaderName) {
    return {
      eco: normalizedEco || prefixMatch?.eco || "",
      name: validHeaderName,
      isDetected: true,
    };
  }

  if (normalizedEco) {
    const ecoFallback =
      ECO_CODE_NAMES[normalizedEco] ?? ecoFamilyFallback(normalizedEco);
    if (ecoFallback) {
      return {
        eco: normalizedEco,
        name: ecoFallback,
        isDetected: true,
      };
    }
  }

  if (params.customStartFen) {
    return {
      eco: normalizedEco,
      name: "Custom Position",
      isDetected: false,
    };
  }

  if ((params.movesSan?.length ?? 0) === 0) {
    return {
      eco: "",
      name: "Starting Position",
      isDetected: false,
    };
  }

  return {
    eco: normalizedEco,
    name: normalizedEco ? `ECO ${normalizedEco}` : "Unclassified Opening",
    isDetected: false,
  };
}
