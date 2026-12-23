import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";

import {
  DEFAULT_PROVIDERS,
  VyuhamAgentRuntime,
  redactSecrets,
  sanitizeSlyData,
  validateManifest,
  validateNetwork,
} from "../../public/runtime/runtime.js";
import {
  ACTION_CATALOG,
  createSiteActions,
  stripPrivateTokens,
} from "../../public/site-actions.js";

const FRONTEND_ROOT = path.resolve(import.meta.dirname, "../..");
const PUBLIC_ROOT = path.join(FRONTEND_ROOT, "public");

const EXPECTED_TOOLS = [
  "website_evaluate_fen",
  "website_get_mistake_queue",
  "website_get_repertoire_line",
  "website_scout_profile",
  "website_load_study_fen",
  "website_record_drill_result",
];

const EXPECTED_AGENTS = [
  "coach_front_man",
  "tactical_auditor",
  "repertoire_drillmaster",
  "prep_scout",
];

function readJson(relPath: string): Record<string, unknown> {
  const raw = fs.readFileSync(path.join(PUBLIC_ROOT, relPath), "utf8");
  return JSON.parse(raw) as Record<string, unknown>;
}

describe("Task AOW-1 & AOW-2 — Open Agentic Web MVP Profile 0.3 Conformance", () => {
  it("declares CORS and explicit Content-Type headers in next.config.ts for all AOW routes", () => {
    const cfg = fs.readFileSync(path.join(FRONTEND_ROOT, "next.config.ts"), "utf8");
    for (const route of [
      "/agent-manifest.json",
      "/vyuham_coach.network.json",
      "/site-actions.js",
      "/runtime/:path*",
      "/.well-known/:path*",
      "/links.json",
    ]) {
      assert.equal(cfg.includes(route), true, `Missing header rule for ${route}`);
    }
    assert.equal(cfg.includes("Access-Control-Allow-Origin"), true);
    assert.equal(cfg.includes("GET, OPTIONS"), true);
    assert.equal(cfg.includes("application/json; charset=utf-8"), true);
    assert.equal(cfg.includes("application/javascript; charset=utf-8"), true);
  });

  it("excludes all public AOW endpoints from src/proxy.ts auth middleware matcher", () => {
    const proxySrc = fs.readFileSync(
      path.join(FRONTEND_ROOT, "src", "proxy.ts"),
      "utf8",
    );
    const matcherMatch = proxySrc.match(/matcher:\s*\[\s*"([^"]+)"\s*,?\s*\]/);
    assert.ok(matcherMatch, "Could not parse matcher regex from src/proxy.ts");
    const matcherRegex = new RegExp(`^${matcherMatch[1].replace(/\\\\/g, "\\")}$`);

    for (const publicPath of [
      "/agent-manifest.json",
      "/vyuham_coach.network.json",
      "/links.json",
      "/agent-mcp.json",
      "/site-actions.js",
      "/runtime/runtime.js",
      "/bridge/action-bridge.html",
      "/.well-known/nsdeploy.json",
    ]) {
      assert.equal(
        matcherRegex.test(publicPath),
        false,
        `Auth proxy matcher must exclude ${publicPath}`,
      );
    }

    assert.equal(
      matcherRegex.test("/dashboard"),
      true,
      "Auth proxy matcher must continue protecting /dashboard",
    );
  });

  it("publishes valid MVP Profile 0.3 manifest, network, nsdeploy discovery, and links.json", () => {
    const manifest = readJson("agent-manifest.json");
    const network = readJson("vyuham_coach.network.json");
    const nsdeploy = readJson(".well-known/nsdeploy.json");
    const links = readJson("links.json");

    const mCheck = validateManifest(manifest);
    assert.equal(mCheck.ok, true, `Manifest validation failed: ${mCheck.errors.join("; ")}`);
    assert.deepEqual(mCheck.warnings, []);

    const nCheck = validateNetwork(network, manifest);
    assert.equal(nCheck.ok, true, `Network validation failed: ${nCheck.errors.join("; ")}`);
    assert.deepEqual(nCheck.warnings, []);

    const deployment = manifest.deployment as Record<string, unknown>;
    assert.equal(deployment.direct_byok, true);
    assert.equal(deployment.mode, "static");

    const llmRouter = manifest.llm_router as Record<string, unknown>;
    assert.equal(llmRouter.base_url, "https://api.otari.ai/api/v1");
    assert.equal(DEFAULT_PROVIDERS.otari_global.baseUrl, "https://api.otari.ai/api/v1");

    const actions = manifest.actions as { agentTools: string[] };
    assert.deepEqual(actions.agentTools, EXPECTED_TOOLS);

    assert.equal(nsdeploy.manifest, "/agent-manifest.json");
    assert.equal(nsdeploy.runtime, "/runtime/runtime.js");
    assert.equal(links.protocol, "nsdeploy-link/v1");
  });

  it("declares all 4 required coaching agents with zero dangling refs or forbidden terms", () => {
    const rawNetwork = fs.readFileSync(
      path.join(PUBLIC_ROOT, "vyuham_coach.network.json"),
      "utf8",
    );
    assert.equal(/multipv/i.test(rawNetwork), false, "Use 'Top Lines' wording only");
    assert.equal(
      /SUPABASE_SERVICE_ROLE_KEY|SUPABASE_JWT_SECRET|sk-[A-Za-z0-9]{16,}/.test(rawNetwork),
      false,
      "No secrets permitted in public network JSON",
    );

    const network = JSON.parse(rawNetwork) as {
      tools: Array<{ name: string; instructions?: string }>;
    };
    const agentNames = network.tools
      .filter((t) => typeof t.instructions === "string")
      .map((t) => t.name);
    assert.deepEqual(agentNames, EXPECTED_AGENTS);
  });

  it("strips secret sly_data keys and redacts BYOK keys cleanly", () => {
    const clean = sanitizeSlyData({
      eco: "C45",
      byok_api_key: "otari_secret_1234",
      supabase_token: "tok_abc",
      nested: {
        lichess_token: "lip_xyz",
        custom_secret: "shh",
        rating: 1650,
      },
    }) as Record<string, unknown>;

    assert.deepEqual(clean, {
      eco: "C45",
      nested: { rating: 1650 },
    });

    const redacted = redactSecrets("Error echoing otari_demo_9999 in trace", [
      "otari_demo_9999",
    ]);
    assert.equal(redacted.includes("otari_demo_9999"), false);
    assert.equal(redacted.includes("[REDACTED]"), true);
  });

  it("runs deterministically without a key and gates write tools behind user confirmation", async () => {
    const manifest = readJson("agent-manifest.json");
    const network = readJson("vyuham_coach.network.json");
    const mockFetch = async (url: string) => ({
      ok: true,
      status: 200,
      json: async () => (url.endsWith("agent-manifest.json") ? manifest : network),
      text: async () => "",
    });

    let writeCalled = false;
    const runtime = new VyuhamAgentRuntime({
      originUrl: "http://localhost:3000",
      fetchImpl: mockFetch,
      siteActions: {
        website_get_mistake_queue: async () => ({ count: 2, items: [] }),
        website_record_drill_result: async () => {
          writeCalled = true;
          return { saved: true };
        },
      },
    });

    const demoRun = await runtime.run({ prompt: "Show my mistakes to review next" });
    assert.equal(demoRun.ok, true);
    assert.equal(demoRun.mode, "deterministic");
    assert.equal(demoRun.agent, "tactical_auditor");
    assert.equal("tool" in demoRun ? demoRun.tool : undefined, "website_get_mistake_queue");

    const denied = await runtime.invokeTool(
      "website_record_drill_result",
      { opening: "C45", pct: 90 },
      { onConfirmWrite: async () => false },
    );
    assert.equal(denied.status, "cancelled");
    assert.equal(writeCalled, false);

    const approved = await runtime.invokeTool(
      "website_record_drill_result",
      { opening: "C45", pct: 90 },
      { onConfirmWrite: async () => true },
    );
    assert.equal(approved.status, "succeeded");
    assert.equal(writeCalled, true);

    // Ensure BYOK errors never leak the visitor key back in answers or traces.
    const failingByokRuntime = new VyuhamAgentRuntime({
      originUrl: "http://localhost:3000",
      fetchImpl: async (url: string) => {
        if (url.endsWith("agent-manifest.json")) {
          return { ok: true, status: 200, json: async () => manifest, text: async () => "" };
        }
        if (url.endsWith("vyuham_coach.network.json")) {
          return { ok: true, status: 200, json: async () => network, text: async () => "" };
        }
        return {
          ok: false,
          status: 401,
          text: async () => "Invalid key: otari_live_secret_5678",
          json: async () => ({}),
        };
      },
    });
    const byokErr = await failingByokRuntime.run({
      prompt: "Check my opening",
      byok: { apiKey: "otari_live_secret_5678" },
    });
    assert.equal(byokErr.ok, false);
    assert.equal(byokErr.answer.includes("otari_live_secret_5678"), false);
    assert.equal(byokErr.answer.includes("[REDACTED]"), true);
  });

  it("exposes all 6 site actions matching agent-manifest.json with strict token scrubbing and spoiler guard", async () => {
    const manifest = readJson("agent-manifest.json");
    const declared = (manifest.actions as { agentTools: string[] }).agentTools;
    const catalogNames = ACTION_CATALOG.map((entry) => entry.name);
    assert.deepEqual(catalogNames, declared);

    const fakeJwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ0ZXN0In0.signature123456";
    const scrubbed = stripPrivateTokens({
      ok: true,
      supabase_token: "sup_tok_123",
      lichess_token: "lip_secret999999",
      byok_api_key: "otk_secret_123456",
      note: `Header Bearer abcdefgh123456 jwt=${fakeJwt} tok=lip_abcdefgh123456`,
    }) as Record<string, unknown>;
    assert.equal("supabase_token" in scrubbed, false);
    assert.equal("lichess_token" in scrubbed, false);
    assert.equal("byok_api_key" in scrubbed, false);
    assert.equal(String(scrubbed.note).includes(fakeJwt), false);
    assert.equal(String(scrubbed.note).includes("lip_abcdefgh123456"), false);
    assert.equal(String(scrubbed.note).includes("abcdefgh123456"), false);

    const actions = createSiteActions({
      getMistakeQueue: async () => ({
        total: 2,
        supabase_token: "should_be_stripped",
        items: [
          {
            id: "m1",
            solved: false,
            bestMove: "Nh7",
            bestMoveSan: "Nh7",
            bestMoveUci: "f6h7",
            topContinuation: "Nh7 Bg2",
            playedMove: "Bxa2",
          },
          {
            id: "m2",
            solved: true,
            bestMove: "Nf3",
            playedMove: "Qh5",
          },
        ],
      }),
    });

    const queueRes = (await actions.website_get_mistake_queue({})) as {
      supabase_token?: string;
      items: Array<Record<string, unknown>>;
    };
    assert.equal("supabase_token" in queueRes, false);
    assert.equal("bestMove" in queueRes.items[0], false);
    assert.equal("bestMoveSan" in queueRes.items[0], false);
    assert.equal("bestMoveUci" in queueRes.items[0], false);
    assert.equal("topContinuation" in queueRes.items[0], false);
    assert.equal(queueRes.items[1].bestMove, "Nf3");
  });

  it("sends BYOK keys exclusively to the configured LLM router and never to FastAPI or Supabase", async () => {
    const manifest = readJson("agent-manifest.json");
    const network = readJson("vyuham_coach.network.json");
    const syntheticKey = "otk_test_isolation_9876";
    const outboundCalls: Array<{ url: string; auth: string }> = [];
    let turn = 0;

    const spyFetch = async (url: string, init?: { headers?: Record<string, string> }) => {
      outboundCalls.push({
        url,
        auth: init?.headers?.Authorization ?? "",
      });
      if (url.endsWith("agent-manifest.json")) {
        return { ok: true, status: 200, json: async () => manifest, text: async () => "" };
      }
      if (url.endsWith("vyuham_coach.network.json")) {
        return { ok: true, status: 200, json: async () => network, text: async () => "" };
      }
      turn += 1;
      if (turn === 1) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [
              {
                message: {
                  role: "assistant",
                  tool_calls: [
                    {
                      id: "call_1",
                      type: "function",
                      function: { name: "website_evaluate_fen", arguments: JSON.stringify({ fen: "startpos" }) },
                    },
                  ],
                },
              },
            ],
          }),
          text: async () => "",
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          choices: [{ message: { role: "assistant", content: "Position looks balanced." } }],
        }),
        text: async () => "",
      };
    };

    const runtime = new VyuhamAgentRuntime({
      originUrl: "https://vyuham.example",
      fetchImpl: spyFetch,
      siteActions: {
        website_evaluate_fen: async () => ({ ok: true, depth: 8, score: { cp: 20 } }),
      },
    });
    const traceEvents: unknown[] = [];
    const res = await runtime.run({
      prompt: "Evaluate position",
      byok: { apiKey: syntheticKey },
      onTrace: (e: unknown) => traceEvents.push(e),
    });

    assert.equal(res.ok, true);
    const keyCalls = outboundCalls.filter((c) => c.auth.includes(syntheticKey));
    assert.ok(keyCalls.length >= 1, "Expected BYOK key to be sent to LLM router");
    for (const call of keyCalls) {
      assert.equal(
        call.url,
        "https://api.otari.ai/api/v1/chat/completions",
        `BYOK key sent to unexpected URL: ${call.url}`,
      );
      assert.equal(call.url.includes("/api/v1/me"), false);
      assert.equal(call.url.includes("supabase"), false);
    }
    assert.equal(JSON.stringify(traceEvents).includes(syntheticKey), false);
    assert.equal(JSON.stringify(res).includes(syntheticKey), false);
  });
});
