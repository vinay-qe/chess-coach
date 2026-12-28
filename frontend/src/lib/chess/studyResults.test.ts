import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  applyResultOverridesToStudies,
  buildStudyChapterResultKey,
  mergeStudyResultMaps,
  recordStudyChapterResultOverride,
  type StudyChapterResultMap,
} from "./studyResults.ts";
import { extractPgnResult, type StoredStudy } from "./studies.ts";

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) ?? null) : null;
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

function makeStudy(overrides: Partial<StoredStudy> = {}): StoredStudy {
  return {
    local_id: "lichess:abc123",
    source: "lichess",
    lichess_study_id: "abc123",
    name: "Club Study",
    relation: "own",
    chapters: [
      {
        index: 0,
        lichess_chapter_id: "ch-1",
        name: "Round 1",
        orientation: "white",
        initial_fen: "",
        pgn: '[Event "Round 1"]\n[Result "*"]\n\n1. e4 e5 *',
        root_id: "root",
        nodes: {},
        mainline_ply_count: 2,
        variation_count: 0,
        comment_count: 0,
      },
    ],
    warnings: [],
    imported_at: "2026-12-28T00:00:00.000Z",
    ...overrides,
  };
}

describe("studyResults durable LWW override store", () => {
  it("normalizes study keys identically across bare and lichess:-prefixed local_id", () => {
    const ch = { lichess_chapter_id: "ch-99", index: 2 };
    const k1 = buildStudyChapterResultKey({ local_id: "studyXYZ", lichess_study_id: "studyXYZ" }, ch);
    const k2 = buildStudyChapterResultKey({ local_id: "lichess:studyXYZ", lichess_study_id: null }, ch);
    assert.equal(k1, "studyXYZ::ch-99");
    assert.equal(k2, "studyXYZ::ch-99");
  });

  it("merges result override maps using LWW (including 1-0 -> 0-1 and 1-0 -> *)", () => {
    const older: StudyChapterResultMap = {
      "s1::c1": { result: "1-0", updatedAt: "2026-12-28T10:00:00.000Z" },
      "s1::c2": { result: "1-0", updatedAt: "2026-12-28T10:05:00.000Z" },
    };
    const newer: StudyChapterResultMap = {
      "s1::c1": { result: "0-1", updatedAt: "2026-12-28T10:10:00.000Z" },
      "s1::c2": { result: "*", updatedAt: "2026-12-28T10:20:00.000Z" },
    };
    const merged = mergeStudyResultMaps(older, newer);
    assert.equal(merged["s1::c1"].result, "0-1");
    assert.equal(merged["s1::c2"].result, "*");

    // Reverse order produces the same LWW result
    const mergedRev = mergeStudyResultMaps(newer, older);
    assert.equal(mergedRev["s1::c1"].result, "0-1");
    assert.equal(mergedRev["s1::c2"].result, "*");
  });

  it("applies saved overrides onto fresh Lichess re-imports and clears unicode ½-½ back to *", () => {
    const storage = new MemoryStorage();
    const study = makeStudy();

    // Save manual 0-1 override
    const map1 = recordStudyChapterResultOverride(
      study,
      study.chapters[0],
      "0-1",
      "2026-12-28T11:00:00.000Z",
      storage,
    );
    const reimported = [makeStudy()]; // fresh [Result "*"]
    const applied1 = applyResultOverridesToStudies(reimported, map1);
    assert.equal(extractPgnResult(applied1[0].chapters[0].pgn), "0-1");
    assert.match(applied1[0].chapters[0].pgn, /\[Result "0-1"\]/);

    // Reset a PGN with trailing unicode ½-½ back to *
    const unicodeDrawStudy = makeStudy({
      chapters: [
        {
          ...study.chapters[0],
          pgn: '[Event "Round 1"]\n[Result "½-½"]\n\n1. e4 e5 ½-½',
        },
      ],
    });
    const map2 = recordStudyChapterResultOverride(
      unicodeDrawStudy,
      unicodeDrawStudy.chapters[0],
      "*",
      "2026-12-28T12:00:00.000Z",
      storage,
    );
    const applied2 = applyResultOverridesToStudies([unicodeDrawStudy], map2);
    assert.equal(extractPgnResult(applied2[0].chapters[0].pgn), "*");
    assert.match(applied2[0].chapters[0].pgn, /\[Result "\*"\]/);
    assert.doesNotMatch(applied2[0].chapters[0].pgn, /½-½/);
    assert.match(applied2[0].chapters[0].pgn, /\*$/);
  });
});
