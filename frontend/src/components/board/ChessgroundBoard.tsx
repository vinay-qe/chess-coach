"use client";

import { useEffect, useRef } from "react";
import { Chessground } from "@lichess-org/chessground";
import type { Api } from "@lichess-org/chessground/api";
import type { Config } from "@lichess-org/chessground/config";
import type { DrawShape } from "@lichess-org/chessground/draw";
import type { Color, Key } from "@lichess-org/chessground/types";

export type BoardTheme = "green" | "brown";

export interface ChessgroundBoardProps {
  fen: string;
  orientation: Color;
  turnColor: Color;
  dests: Map<Key, Key[]>;
  lastMove?: [Key, Key];
  inCheck: boolean;
  theme?: BoardTheme;
  autoShapes?: DrawShape[];
  clearShapesToken?: number;
  syncToken?: number;
  onMove: (orig: Key, dest: Key) => void;
}

export function ChessgroundBoard({
  fen,
  orientation,
  turnColor,
  dests,
  lastMove,
  inCheck,
  theme = "green",
  autoShapes = [],
  clearShapesToken = 0,
  syncToken = 0,
  onMove,
}: ChessgroundBoardProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const apiRef = useRef<Api | null>(null);
  const onMoveRef = useRef(onMove);

  useEffect(() => {
    onMoveRef.current = onMove;
  }, [onMove]);

  // Mount Chessground once and keep its bounds synced on container resize.
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    const initialConfig: Config = {
      fen,
      orientation,
      turnColor,
      lastMove,
      check: inCheck ? turnColor : false,
      coordinates: true,
      animation: { enabled: true, duration: 180 },
      highlight: { lastMove: true, check: true },
      movable: {
        free: false,
        color: turnColor,
        dests,
        showDests: true,
        events: {
          after: (orig, dest) => onMoveRef.current(orig, dest),
        },
      },
      premovable: { enabled: false },
      drawable: {
        enabled: true,
        visible: true,
        eraseOnMovablePieceClick: true,
        autoShapes,
      },
    };

    const api = Chessground(el, initialConfig);
    apiRef.current = api;

    const observer = new ResizeObserver(() => {
      api.redrawAll();
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      api.destroy();
      apiRef.current = null;
    };
    // Initial mount only; subsequent updates go through api.set() below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Push board state updates (and snap back rejected drill moves via syncToken).
  useEffect(() => {
    const api = apiRef.current;
    if (!api) return;
    api.set({
      fen,
      orientation,
      turnColor,
      lastMove,
      check: inCheck ? turnColor : false,
      movable: {
        free: false,
        color: turnColor,
        dests,
        showDests: true,
        events: {
          after: (orig, dest) => onMoveRef.current(orig, dest),
        },
      },
      drawable: {
        autoShapes,
      },
    });
  }, [fen, orientation, turnColor, dests, lastMove, inCheck, autoShapes, syncToken]);

  // Allow parent toolbar to clear user-drawn coaching arrows/circles on demand.
  useEffect(() => {
    if (clearShapesToken > 0) {
      apiRef.current?.setShapes([]);
    }
  }, [clearShapesToken]);

  return (
    <div
      className={`relative aspect-square w-full overflow-hidden rounded-lg border border-slate-300 shadow-sm ${
        theme === "green" ? "cg-theme-green" : "cg-theme-brown"
      }`}
    >
      <div ref={hostRef} id="chessground-board" className="cg-wrap h-full w-full" />
    </div>
  );
}
