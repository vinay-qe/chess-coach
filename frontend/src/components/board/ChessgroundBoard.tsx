"use client";

import { useEffect, useRef } from "react";
import { Chessground } from "@lichess-org/chessground";
import type { Api } from "@lichess-org/chessground/api";
import type { Config } from "@lichess-org/chessground/config";
import type { DrawShape } from "@lichess-org/chessground/draw";
import type { Color, Key } from "@lichess-org/chessground/types";

export type BoardTheme = "indigo" | "green" | "brown";

export interface ChessgroundBoardProps {
  fen: string;
  orientation: Color;
  turnColor: Color;
  dests: Map<Key, Key[]>;
  lastMove?: [Key, Key];
  inCheck: boolean;
  theme?: BoardTheme;
  frameless?: boolean;
  autoShapes?: DrawShape[];
  clearShapesToken?: number;
  syncToken?: number;
  viewOnly?: boolean;
  selectableEnabled?: boolean;
  onSelectSquare?: (square: Key) => void;
  onMove: (orig: Key, dest: Key) => void;
}

const THEME_CLASS: Record<BoardTheme, string> = {
  indigo: "cg-theme-indigo",
  green: "cg-theme-green",
  brown: "cg-theme-brown",
};

export function ChessgroundBoard({
  fen,
  orientation,
  turnColor,
  dests,
  lastMove,
  inCheck,
  theme = "indigo",
  frameless = false,
  autoShapes = [],
  clearShapesToken = 0,
  syncToken = 0,
  viewOnly = false,
  selectableEnabled = true,
  onSelectSquare,
  onMove,
}: ChessgroundBoardProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const apiRef = useRef<Api | null>(null);
  const onMoveRef = useRef(onMove);
  const onSelectSquareRef = useRef(onSelectSquare);

  useEffect(() => {
    onMoveRef.current = onMove;
  }, [onMove]);

  useEffect(() => {
    onSelectSquareRef.current = onSelectSquare;
  }, [onSelectSquare]);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;

    const initialConfig: Config = {
      fen,
      orientation,
      turnColor,
      lastMove,
      check: inCheck ? turnColor : false,
      viewOnly,
      coordinates: true,
      animation: { enabled: true, duration: 180 },
      highlight: { lastMove: true, check: true },
      selectable: { enabled: selectableEnabled },
      draggable: { enabled: !onSelectSquare || dests.size > 0 },
      movable: {
        free: false,
        color: turnColor,
        dests,
        showDests: true,
        events: {
          after: (orig, dest) => onMoveRef.current(orig, dest),
        },
      },
      events: {
        select: (key) => onSelectSquareRef.current?.(key),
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const lastMoveKey = lastMove ? `${lastMove[0]}-${lastMove[1]}` : "";
  const autoShapesKey = autoShapes
    .map((s) => `${s.orig}-${s.dest ?? ""}-${s.brush ?? ""}`)
    .join("|");
  const hasSelectHandler = Boolean(onSelectSquare);

  useEffect(() => {
    const api = apiRef.current;
    if (!api) return;
    api.set({
      fen,
      orientation,
      turnColor,
      lastMove,
      check: inCheck ? turnColor : false,
      viewOnly,
      selectable: { enabled: selectableEnabled },
      draggable: { enabled: !hasSelectHandler || dests.size > 0 },
      movable: {
        free: false,
        color: turnColor,
        dests,
        showDests: true,
        events: {
          after: (orig, dest) => onMoveRef.current(orig, dest),
        },
      },
      events: {
        select: (key) => onSelectSquareRef.current?.(key),
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fen, orientation, turnColor, dests, lastMoveKey, inCheck, syncToken, viewOnly, selectableEnabled, hasSelectHandler]);

  useEffect(() => {
    const api = apiRef.current;
    if (!api) return;
    api.setAutoShapes(autoShapes);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoShapesKey, fen]);

  useEffect(() => {
    if (clearShapesToken > 0) {
      apiRef.current?.setShapes([]);
    }
  }, [clearShapesToken]);

  const innerBoard = (
    <div
      data-board-theme={theme}
      className={`relative aspect-square w-full overflow-hidden rounded-lg ${THEME_CLASS[theme]}`}
    >
      <div ref={hostRef} className="cg-wrap h-full w-full" />
    </div>
  );

  if (frameless) return innerBoard;

  return (
    <div className="box-border h-full w-full overflow-hidden rounded-2xl border-[6px] border-[#0B0F1A] bg-[#0B0F1A] shadow-[0_18px_38px_-16px_rgba(11,15,26,0.45)]">
      <div
        data-board-theme={theme}
        className={`relative h-full w-full overflow-hidden rounded-lg ${THEME_CLASS[theme]}`}
      >
        <div ref={hostRef} className="cg-wrap h-full w-full" />
      </div>
    </div>
  );
}
