"use client";

import { useCallback, useSyncExternalStore } from "react";
import type { BoardTheme } from "@/components/board/ChessgroundBoard";

export const BOARD_THEME_STORAGE_KEY = "vyuham.boardTheme.v1";
export const BOARD_THEME_EVENT = "vyuham:board-theme";
export const DEFAULT_BOARD_THEME: BoardTheme = "brown";

export function isValidBoardTheme(val: unknown): val is BoardTheme {
  return val === "indigo" || val === "green" || val === "brown";
}

export function readStoredBoardTheme(): BoardTheme {
  if (typeof window === "undefined") return DEFAULT_BOARD_THEME;
  try {
    const raw = window.localStorage.getItem(BOARD_THEME_STORAGE_KEY);
    return isValidBoardTheme(raw) ? raw : DEFAULT_BOARD_THEME;
  } catch {
    return DEFAULT_BOARD_THEME;
  }
}

export function writeStoredBoardTheme(theme: BoardTheme): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(BOARD_THEME_STORAGE_KEY, theme);
  } catch {
    // ignore storage quota failures
  }
  window.dispatchEvent(new CustomEvent<BoardTheme>(BOARD_THEME_EVENT, { detail: theme }));
}

function subscribeBoardTheme(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onCustom = () => onChange();
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key === BOARD_THEME_STORAGE_KEY) {
      onChange();
    }
  };
  window.addEventListener(BOARD_THEME_EVENT, onCustom);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(BOARD_THEME_EVENT, onCustom);
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * Shared board-theme preference synchronized across /studies, /studio, /openings,
 * and /mistakes (plus other browser tabs) via localStorage + custom event.
 */
export function useBoardTheme(): [BoardTheme, (next: BoardTheme) => void] {
  const theme = useSyncExternalStore(
    subscribeBoardTheme,
    readStoredBoardTheme,
    () => DEFAULT_BOARD_THEME,
  );
  const setTheme = useCallback((next: BoardTheme) => {
    writeStoredBoardTheme(next);
  }, []);
  return [theme, setTheme];
}
