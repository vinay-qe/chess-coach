import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

const FRONTEND_ROOT = path.resolve(import.meta.dirname, "../..");
const SRC_ROOT = path.join(FRONTEND_ROOT, "src");
const NEXT_STATIC_ROOT = path.join(FRONTEND_ROOT, ".next", "static");

function walkFiles(dir: string, excludedDirs: Set<string>): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (excludedDirs.has(entry.name)) continue;
      results.push(...walkFiles(full, excludedDirs));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

describe("Task 0.3 — Frontend Security Boundaries & Terminology Guards", () => {
  it("never exposes server-side secrets or raw HTML injection sinks in client src/", () => {
    const clientFiles = walkFiles(
      SRC_ROOT,
      new Set(["api", "node_modules", "__tests__"]),
    ).filter((f) => /\.(ts|tsx|js|jsx|mjs)$/.test(f) && !f.endsWith(".test.ts"));

    const forbiddenPatterns = [
      "SUPABASE_SERVICE_ROLE_KEY",
      "SUPABASE_JWT_SECRET",
      "NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY",
      "dangerouslySetInnerHTML",
    ];
    const jwtRolePattern = /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/;

    for (const file of clientFiles) {
      const text = fs.readFileSync(file, "utf8");
      const rel = path.relative(FRONTEND_ROOT, file);
      for (const pat of forbiddenPatterns) {
        assert.equal(
          text.includes(pat),
          false,
          `Forbidden token '${pat}' found in client file ${rel}`,
        );
      }
      assert.equal(
        jwtRolePattern.test(text),
        false,
        `Embedded JWT literal found in client file ${rel}`,
      );
    }
  });

  it("never exposes 'MultiPV' terminology in UI code", () => {
    const uiFiles = walkFiles(
      SRC_ROOT,
      new Set(["node_modules", "__tests__"]),
    ).filter((f) => /\.(ts|tsx)$/.test(f) && !f.endsWith(".test.ts"));

    for (const file of uiFiles) {
      const text = fs.readFileSync(file, "utf8");
      const rel = path.relative(FRONTEND_ROOT, file);
      assert.equal(
        /multipv/i.test(text),
        false,
        `Use 'Top Lines' instead of 'MultiPV' in ${rel}`,
      );
    }
  });

  it("never leaks server secret variable names into compiled .next/static client bundles", () => {
    if (!fs.existsSync(NEXT_STATIC_ROOT)) {
      return; // skipped before production build
    }
    const jsBundles = walkFiles(NEXT_STATIC_ROOT, new Set([])).filter((f) =>
      f.endsWith(".js"),
    );
    for (const file of jsBundles) {
      const text = fs.readFileSync(file, "utf8");
      const rel = path.relative(FRONTEND_ROOT, file);
      assert.equal(
        text.includes("SUPABASE_SERVICE_ROLE_KEY"),
        false,
        `SUPABASE_SERVICE_ROLE_KEY leaked into client bundle ${rel}`,
      );
      assert.equal(
        text.includes("SUPABASE_JWT_SECRET"),
        false,
        `SUPABASE_JWT_SECRET leaked into client bundle ${rel}`,
      );
    }
  });
});
