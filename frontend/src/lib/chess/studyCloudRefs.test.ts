import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { StoredStudy } from "./studies.ts";
import {
  applyCloudStudyRefMetadata,
  findMissingLichessStudyRefs,
  mergeCloudStudyRefs,
  readCloudStudyRefsFromMetadata,
  removeCloudStudyRef,
  studyToCloudRef,
  upsertCloudStudyRef,
} from "./studyCloudRefs.ts";

function makeStudy(overrides: Partial<StoredStudy> = {}): StoredStudy {
  return {
    local_id: "lichess:AbCd1234",
    source: "lichess",
    lichess_study_id: "AbCd1234",
    name: "Howard Ridout Memorial",
    author_username: "NagunV",
    relation: "own",
    source_url: "https://lichess.org/study/AbCd1234",
    chapters: [],
    warnings: [],
    imported_at: "2026-12-29T10:00:00.000Z",
    ...overrides,
  };
}

describe("studyCloudRefs", () => {
  it("converts a study to a compact CloudStudyRef using lichess_study_id as key", () => {
    const ref = studyToCloudRef(makeStudy({ is_repertoire: true }));
    assert.equal(ref.key, "AbCd1234");
    assert.equal(ref.lichess_study_id, "AbCd1234");
    assert.equal(ref.is_repertoire, true);
    assert.equal(ref.source, "lichess");
    assert.equal(ref.name, "Howard Ridout Memorial");
  });

  it("reads valid refs and drops malformed metadata entries", () => {
    const refs = readCloudStudyRefsFromMetadata({
      saved_study_refs: [
        null,
        "bad",
        { key: "", name: "No Key" },
        { key: "k1", name: "" },
        {
          key: "AbCd1234",
          lichess_study_id: "AbCd1234",
          name: "Valid Study",
          source: "lichess",
          relation: "coach",
          is_repertoire: false,
          updated_at: "2026-12-29T12:00:00.000Z",
        },
        {
          key: "AbCd1234",
          lichess_study_id: "AbCd1234",
          name: "Duplicate Should Drop",
        },
      ],
    });
    assert.equal(refs.length, 1);
    assert.equal(refs[0].name, "Valid Study");
    assert.equal(refs[0].relation, "coach");
    assert.equal(refs[0].is_repertoire, false);
  });

  it("upserts, dedupes by lichess_study_id, and preserves existing is_repertoire when undefined", () => {
    const initial = upsertCloudStudyRef([], makeStudy({ is_repertoire: true }));
    const updated = upsertCloudStudyRef(
      initial,
      makeStudy({
        local_id: "AbCd1234",
        name: "Renamed Study",
        is_repertoire: undefined,
        imported_at: "2026-12-29T15:00:00.000Z",
      }),
    );
    assert.equal(updated.length, 1);
    assert.equal(updated[0].name, "Renamed Study");
    assert.equal(updated[0].is_repertoire, true);
  });

  it("removes a study ref by lichess_study_id or local_id", () => {
    const refs = mergeCloudStudyRefs([], [
      makeStudy({ lichess_study_id: "S1", local_id: "lichess:S1" }),
      makeStudy({ lichess_study_id: null, local_id: "pgn-123", source: "pgn", name: "PGN Study" }),
    ]);
    assert.equal(refs.length, 2);
    const afterFirst = removeCloudStudyRef(refs, { lichess_study_id: "S1" });
    assert.equal(afterFirst.length, 1);
    assert.equal(afterFirst[0].key, "pgn-123");
    const afterSecond = removeCloudStudyRef(afterFirst, { local_id: "pgn-123" });
    assert.equal(afterSecond.length, 0);
  });

  it("caps merged refs to maxRefs keeping newest first", () => {
    const many = Array.from({ length: 60 }, (_, i) =>
      makeStudy({
        local_id: `s-${i}`,
        lichess_study_id: `L${i}`,
        name: `Study ${i}`,
        imported_at: new Date(Date.UTC(2026, 11, 1, 0, i, 0)).toISOString(),
      }),
    );
    const merged = mergeCloudStudyRefs([], many, 50);
    assert.equal(merged.length, 50);
    assert.equal(merged[0].lichess_study_id, "L59");
    assert.equal(merged[49].lichess_study_id, "L10");
  });

  it("finds missing Lichess study refs not present in existing studies", () => {
    const refs = mergeCloudStudyRefs([], [
      makeStudy({ lichess_study_id: "KEEP1", local_id: "KEEP1" }),
      makeStudy({ lichess_study_id: "MISS2", local_id: "MISS2" }),
      makeStudy({ lichess_study_id: null, local_id: "pgn-only", source: "pgn" }),
    ]);
    const existing = [makeStudy({ lichess_study_id: "KEEP1", local_id: "lichess:KEEP1" })];
    const missing = findMissingLichessStudyRefs(refs, existing);
    assert.deepEqual(missing.map((m) => m.lichess_study_id), ["MISS2"]);
  });

  it("restores is_repertoire onto studies missing explicit boolean flag", () => {
    const refs = upsertCloudStudyRef([], makeStudy({ is_repertoire: true }));
    const hydrated = applyCloudStudyRefMetadata(
      [makeStudy({ is_repertoire: undefined }), makeStudy({ lichess_study_id: "OTHER", local_id: "OTHER", is_repertoire: false })],
      refs,
    );
    assert.equal(hydrated[0].is_repertoire, true);
    assert.equal(hydrated[1].is_repertoire, false);
  });
});
