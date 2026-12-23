/**
 * Vyuham Chess — Browser-Native Open Agentic Web Runtime (MVP Profile 0.3)
 *
 * Zero-dependency ES module that loads and validates /agent-manifest.json and
 * /vyuham_coach.network.json, enforces fail-closed security boundaries
 * (sly_data secret stripping, BYOK key redaction, user confirmation on writes,
 * bounded steps/depth, and cycle detection), and executes either:
 *   1. Deterministic Guest Demo routing (no API key required), or
 *   2. Direct browser BYOK OpenAI-compatible tool-calling (default: Mozilla Otari).
 *
 * API keys are used strictly from the browser caller to the configured LLM
 * router and are never sent to Vyuham backend or Supabase endpoints.
 */

export const RUNTIME_VERSION = "0.3.0";

export const DEFAULT_PROVIDERS = Object.freeze({
  otari_global: Object.freeze({
    id: "otari_global",
    label: "Mozilla Otari (Global)",
    baseUrl: "https://api.otari.ai/api/v1",
    defaultModel: "alibaba/qwen3.8-flash",
  }),
  otari_eu: Object.freeze({
    id: "otari_eu",
    label: "Mozilla Otari (EU)",
    baseUrl: "https://eu.api.otari.ai/api/v1",
    defaultModel: "alibaba/qwen3.8-flash",
  }),
  openrouter: Object.freeze({
    id: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "openai/gpt-4o-mini",
  }),
  openai: Object.freeze({
    id: "openai",
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o-mini",
  }),
  anthropic: Object.freeze({
    id: "anthropic",
    label: "Anthropic (OpenAI-compatible)",
    baseUrl: "https://api.anthropic.com/v1",
    defaultModel: "claude-3-5-haiku-latest",
  }),
});

export const WRITE_TOOLS = new Set([
  "website_load_study_fen",
  "website_record_drill_result",
]);

export const BLOCKED_SLY_KEYS = Object.freeze([
  "byok_api_key",
  "api_key",
  "apikey",
  "authorization",
  "supabase_token",
  "access_token",
  "refresh_token",
  "lichess_token",
  "cookie",
  "secret",
]);

const BLOCKED_KEY_SET = new Set(BLOCKED_SLY_KEYS.map((k) => k.toLowerCase()));

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Recursively removes blocked secret/credential fields from sly_data objects.
 */
export function sanitizeSlyData(data, seen = new WeakSet()) {
  if (data === null || data === undefined) return {};
  if (typeof data !== "object") return data;
  if (seen.has(data)) return undefined;
  seen.add(data);

  if (Array.isArray(data)) {
    return data
      .map((item) => sanitizeSlyData(item, seen))
      .filter((item) => item !== undefined);
  }

  const out = {};
  for (const [key, value] of Object.entries(data)) {
    const normalized = key.toLowerCase();
    if (
      BLOCKED_KEY_SET.has(normalized) ||
      normalized.endsWith("_api_key") ||
      normalized.endsWith("_token") ||
      normalized.endsWith("_secret")
    ) {
      continue;
    }
    const clean = sanitizeSlyData(value, seen);
    if (clean !== undefined) {
      out[key] = clean;
    }
  }
  return out;
}

/**
 * Scrubs raw secret strings (such as BYOK keys) from messages and trace text.
 */
export function redactSecrets(text, secretValues = []) {
  let out = typeof text === "string" ? text : String(text ?? "");
  for (const secret of secretValues) {
    if (typeof secret === "string" && secret.trim().length >= 4) {
      out = out.split(secret).join("[REDACTED]");
    }
  }
  return out;
}

/**
 * Fail-closed validator for /agent-manifest.json (MVP Profile 0.3).
 */
export function validateManifest(manifest) {
  const errors = [];
  const warnings = [];

  if (!isPlainObject(manifest)) {
    return { ok: false, errors: ["Manifest must be a JSON object."], warnings };
  }
  if (typeof manifest.brand !== "string" || !manifest.brand.trim()) {
    errors.push("Manifest is missing a non-empty 'brand' string.");
  }
  if (!Array.isArray(manifest.networks) || manifest.networks.length === 0) {
    errors.push("Manifest must declare a non-empty 'networks' array.");
  } else {
    for (const [idx, net] of manifest.networks.entries()) {
      if (!isPlainObject(net)) {
        errors.push(`networks[${idx}] must be an object.`);
        continue;
      }
      if (typeof net.name !== "string" || !net.name.trim()) {
        errors.push(`networks[${idx}] is missing 'name'.`);
      }
      if (typeof net.front_man !== "string" || !net.front_man.trim()) {
        errors.push(`networks[${idx}] is missing 'front_man'.`);
      }
      if (typeof net.hocon !== "string" || !net.hocon.trim()) {
        errors.push(`networks[${idx}] is missing 'hocon' path.`);
      }
    }
  }

  if (!isPlainObject(manifest.llm_router)) {
    errors.push("Manifest is missing 'llm_router' object.");
  } else {
    const baseUrl = manifest.llm_router.base_url;
    if (typeof baseUrl !== "string" || !/^https?:\/\//.test(baseUrl)) {
      errors.push("llm_router.base_url must be a valid http(s) URL.");
    }
  }

  if (!isPlainObject(manifest.deployment)) {
    errors.push("Manifest is missing 'deployment' object.");
  } else if (manifest.deployment.direct_byok !== true) {
    errors.push("deployment.direct_byok must be true for browser-native BYOK runtime.");
  }

  if (!Array.isArray(manifest.allowed_peers)) {
    warnings.push("Manifest 'allowed_peers' should be an array (empty when closed).");
  }

  if (!isPlainObject(manifest.actions) || !Array.isArray(manifest.actions.agentTools)) {
    errors.push("Manifest must declare 'actions.agentTools' as an array.");
  }

  return { ok: errors.length === 0, errors, warnings };
}

/**
 * Fail-closed validator for Neuro SAN .network.json definitions.
 * @param {Record<string, unknown> | null | undefined} network
 * @param {Record<string, unknown> | null} [manifest]
 */
export function validateNetwork(network, manifest = null) {
  const errors = [];
  const warnings = [];

  if (!isPlainObject(network)) {
    return { ok: false, errors: ["Network must be a JSON object."], warnings };
  }
  if (!Array.isArray(network.tools) || network.tools.length === 0) {
    return { ok: false, errors: ["Network must define a non-empty 'tools' array."], warnings };
  }

  if (network.max_steps !== undefined) {
    if (!Number.isInteger(network.max_steps) || network.max_steps <= 0) {
      errors.push("network.max_steps must be a positive integer.");
    }
  }

  const byName = new Map();
  for (const [idx, entry] of network.tools.entries()) {
    if (!isPlainObject(entry) || typeof entry.name !== "string" || !entry.name.trim()) {
      errors.push(`tools[${idx}] is missing a valid 'name'.`);
      continue;
    }
    if (byName.has(entry.name)) {
      errors.push(`Duplicate tool/agent name '${entry.name}'.`);
      continue;
    }
    byName.set(entry.name, entry);
  }

  const declaredActions = new Set(
    isPlainObject(manifest) && Array.isArray(manifest.actions?.agentTools)
      ? manifest.actions.agentTools
      : [],
  );

  let frontManName = null;
  if (isPlainObject(manifest) && Array.isArray(manifest.networks) && manifest.networks[0]) {
    frontManName = manifest.networks[0].front_man || null;
  }
  if (!frontManName) {
    const firstAgent = network.tools.find(
      (entry) => isPlainObject(entry) && typeof entry.instructions === "string",
    );
    frontManName = firstAgent?.name || null;
  }

  if (!frontManName || !byName.has(frontManName)) {
    errors.push(`Declared front_man '${frontManName ?? ""}' is missing from network.tools.`);
  }

  for (const [name, entry] of byName.entries()) {
    if (typeof entry.toolbox === "string") {
      if (declaredActions.size > 0 && !declaredActions.has(entry.toolbox)) {
        warnings.push(`Toolbox '${name}' is not listed in manifest.actions.agentTools.`);
      }
      continue;
    }
    if (Array.isArray(entry.tools)) {
      for (const ref of entry.tools) {
        if (typeof ref !== "string") {
          errors.push(`Agent '${name}' contains a non-string tool reference.`);
          continue;
        }
        if (!byName.has(ref) && !declaredActions.has(ref)) {
          errors.push(`Agent '${name}' references unknown tool '${ref}'.`);
        }
      }
    }
  }

  if (declaredActions.size > 0) {
    for (const actionName of declaredActions) {
      if (!byName.has(actionName)) {
        errors.push(`Manifest action '${actionName}' is missing from network.tools.`);
      }
    }
  }

  // Verify reachability from front_man.
  if (frontManName && byName.has(frontManName)) {
    const visited = new Set();
    const queue = [frontManName];
    while (queue.length > 0) {
      const current = queue.shift();
      if (visited.has(current)) continue;
      visited.add(current);
      const spec = byName.get(current);
      if (Array.isArray(spec?.tools)) {
        for (const ref of spec.tools) {
          if (typeof ref === "string" && byName.has(ref) && !visited.has(ref)) {
            queue.push(ref);
          }
        }
      }
    }
    for (const [name, entry] of byName.entries()) {
      if (typeof entry.instructions === "string" && !visited.has(name)) {
        warnings.push(`Agent '${name}' is unreachable from '${frontManName}'.`);
      }
    }
  }

  return { ok: errors.length === 0, errors, warnings };
}

/**
 * Expands {placeholder} tokens in agent instructions from network.commondefs.
 */
export function expandInstructions(agent, network) {
  let text = typeof agent?.instructions === "string" ? agent.instructions : "";
  const replacements = network?.commondefs?.replacement_strings;
  if (!isPlainObject(replacements)) return text.trim();
  for (const [key, value] of Object.entries(replacements)) {
    if (typeof value === "string") {
      text = text.split(`{${key}}`).join(value);
    }
  }
  return text.trim();
}

function classifyPromptSpecialist(prompt) {
  const q = String(prompt ?? "").toLowerCase();
  if (/(scout|opponent|tournament|lichess|chess\.com|prep|round|pairing)/.test(q)) {
    return "prep_scout";
  }
  if (/(repertoire|opening|gate|sm-2|sm2|drill|mainline|eco|study line)/.test(q)) {
    return "repertoire_drillmaster";
  }
  return "tactical_auditor";
}

function extractCandidateFen(prompt) {
  const text = String(prompt ?? "");
  const match = text.match(/\b([rnbqkpRNBQKP1-8]{1,8}(?:\/[rnbqkpRNBQKP1-8]{1,8}){7}\s+[wb]\s+(?:K?Q?k?q?|-)\s+(?:[a-h][36]|-)\s+\d+\s+\d+)\b/);
  return match ? match[1] : null;
}

function isWriteTool(toolName) {
  return WRITE_TOOLS.has(toolName);
}

/**
 * Browser-native runner for the Vyuham Chess multi-agent network.
 */
export class VyuhamAgentRuntime {
  constructor(options = {}) {
    const defaultOrigin =
      typeof globalThis.location?.origin === "string"
        ? globalThis.location.origin
        : "http://localhost:3000";
    this.originUrl = String(options.originUrl || defaultOrigin).replace(/\/$/, "");
    this.fetchImpl = options.fetchImpl || globalThis.fetch?.bind(globalThis);
    this.siteActions = options.siteActions || null;
    this.maxDepth = Number.isInteger(options.maxDepth) && options.maxDepth > 0 ? options.maxDepth : 3;
    this.maxSteps = Number.isInteger(options.maxSteps) && options.maxSteps > 0 ? options.maxSteps : 12;
    this.timeoutMs = Number.isInteger(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : 20000;
    this.manifest = null;
    this.network = null;
    this.loaded = false;
  }

  async load() {
    if (typeof this.fetchImpl !== "function") {
      throw new Error("No fetch implementation available for VyuhamAgentRuntime.");
    }
    const manifestUrl = `${this.originUrl}/agent-manifest.json`;
    const manifestRes = await this.fetchImpl(manifestUrl);
    if (!manifestRes.ok) {
      throw new Error(`Failed to fetch ${manifestUrl}: HTTP ${manifestRes.status}`);
    }
    const manifest = await manifestRes.json();
    const manifestCheck = validateManifest(manifest);
    if (!manifestCheck.ok) {
      throw new Error(`Invalid agent-manifest.json: ${manifestCheck.errors.join(" ")}`);
    }

    const primaryNet = manifest.networks[0];
    const networkPath = String(primaryNet.hocon).replace(/^\.\//, "");
    const networkUrl = /^https?:\/\//.test(networkPath)
      ? networkPath
      : `${this.originUrl}/${networkPath}`;
    const networkRes = await this.fetchImpl(networkUrl);
    if (!networkRes.ok) {
      throw new Error(`Failed to fetch ${networkUrl}: HTTP ${networkRes.status}`);
    }
    const network = await networkRes.json();
    const networkCheck = validateNetwork(network, manifest);
    if (!networkCheck.ok) {
      throw new Error(`Invalid network definition: ${networkCheck.errors.join(" ")}`);
    }

    this.manifest = manifest;
    this.network = network;
    this.loaded = true;
    return { manifest, network, warnings: [...manifestCheck.warnings, ...networkCheck.warnings] };
  }

  getSiteActions() {
    if (this.siteActions && typeof this.siteActions === "object") {
      return this.siteActions;
    }
    if (typeof globalThis.__VYUHUM_SITE_ACTIONS__ === "object" && globalThis.__VYUHUM_SITE_ACTIONS__) {
      return globalThis.__VYUHUM_SITE_ACTIONS__;
    }
    return {};
  }

  listAgents() {
    if (!Array.isArray(this.network?.tools)) return [];
    return this.network.tools.filter((entry) => typeof entry?.instructions === "string");
  }

  getAgent(name) {
    if (!Array.isArray(this.network?.tools)) return null;
    return this.network.tools.find((entry) => entry?.name === name) || null;
  }

  async invokeTool(toolName, args = {}, context = {}) {
    const cleanSly = sanitizeSlyData(context.slyData);
    const trace = Array.isArray(context.trace) ? context.trace : null;
    const onTrace = typeof context.onTrace === "function" ? context.onTrace : null;
    const emit = (event) => {
      if (trace) trace.push(event);
      if (onTrace) onTrace(event);
    };

    const actions = this.getSiteActions();
    const cleanArgs = sanitizeSlyData(args);

    if (isWriteTool(toolName)) {
      const confirmFn = context.onConfirmWrite;
      let approved = false;
      if (typeof confirmFn === "function") {
        approved = Boolean(await confirmFn({ tool: toolName, args: cleanArgs }));
      }
      if (!approved) {
        const cancelled = {
          status: "cancelled",
          tool: toolName,
          reason: "User confirmation required before write action.",
        };
        emit({ type: "tool.cancelled", tool: toolName, reason: cancelled.reason });
        return cancelled;
      }
    }

    const fn = actions?.[toolName];
    if (typeof fn !== "function") {
      const unavailable = {
        status: "unavailable",
        tool: toolName,
        reason: "Site action bridge not mounted yet.",
      };
      emit({ type: "tool.unavailable", tool: toolName, reason: unavailable.reason });
      return unavailable;
    }

    try {
      emit({ type: "tool.call", tool: toolName, args: cleanArgs });
      const result = await fn(cleanArgs, { slyData: cleanSly });
      const cleanResult = sanitizeSlyData(result);
      emit({ type: "tool.result", tool: toolName, status: "succeeded" });
      return { status: "succeeded", tool: toolName, result: cleanResult };
    } catch (error) {
      const message = redactSecrets(
        error instanceof Error ? error.message : String(error),
        context.secrets || [],
      );
      emit({ type: "tool.error", tool: toolName, error: message });
      return { status: "error", tool: toolName, error: message };
    }
  }

  async run(options = {}) {
    if (!this.loaded) {
      await this.load();
    }
    const prompt = String(options.prompt ?? "").trim();
    const byok = isPlainObject(options.byok) ? options.byok : null;
    const secretList = byok?.apiKey ? [byok.apiKey] : [];
    const trace = [];
    const onTrace = (evt) => {
      const safeEvt = JSON.parse(redactSecrets(JSON.stringify(evt), secretList));
      trace.push(safeEvt);
      if (typeof options.onTrace === "function") options.onTrace(safeEvt);
    };

    const frontManName = this.manifest.networks[0].front_man;
    const stepLimit = Math.min(this.maxSteps, this.network.max_steps || this.maxSteps);
    const cleanSly = sanitizeSlyData(options.slyData);

    // Direct browser BYOK OpenAI-compatible loop when visitor supplies an API key.
    if (byok?.apiKey && typeof byok.apiKey === "string" && byok.apiKey.trim()) {
      const apiKey = byok.apiKey.trim();
      const baseUrl = String(byok.baseUrl || this.manifest.llm_router.base_url).replace(/\/$/, "");
      const model = String(
        byok.model ||
          this.manifest.llm_router.default_model ||
          this.network.llm_config?.model_name ||
          "alibaba/qwen3.8-flash",
      );
      return this.#runWithByok({
        prompt,
        apiKey,
        baseUrl,
        model,
        frontManName,
        stepLimit,
        slyData: cleanSly,
        onConfirmWrite: options.onConfirmWrite,
        onTrace,
        signal: options.signal,
      });
    }

    // Deterministic Guest Demo Mode (zero API key required).
    return this.#runDeterministic({
      prompt,
      frontManName,
      slyData: cleanSly,
      onConfirmWrite: options.onConfirmWrite,
      onTrace,
    });
  }

  async #runDeterministic({ prompt, frontManName, slyData, onTrace }) {
    const visitedAgents = new Set([frontManName]);
    onTrace({ type: "agent.start", agent: frontManName, mode: "deterministic" });

    const specialistName = classifyPromptSpecialist(prompt);
    if (visitedAgents.has(specialistName) || visitedAgents.size > this.maxDepth) {
      return {
        ok: false,
        mode: "deterministic",
        agent: frontManName,
        tool: null,
        toolResult: null,
        answer: "Delegation halted by cycle/depth guard.",
        trace: [],
      };
    }
    visitedAgents.add(specialistName);
    onTrace({ type: "agent.delegate", from: frontManName, to: specialistName });

    const localTrace = [];
    const actions = this.getSiteActions();
    let toolResult = null;
    let selectedTool = null;

    if (specialistName === "tactical_auditor") {
      const fen = extractCandidateFen(prompt);
      if (fen && typeof actions.website_evaluate_fen === "function") {
        selectedTool = "website_evaluate_fen";
        toolResult = await this.invokeTool(
          selectedTool,
          { fen },
          { slyData, trace: localTrace, onTrace },
        );
      } else if (typeof actions.website_get_mistake_queue === "function") {
        selectedTool = "website_get_mistake_queue";
        toolResult = await this.invokeTool(
          selectedTool,
          { limit: 5 },
          { slyData, trace: localTrace, onTrace },
        );
      }
    } else if (specialistName === "repertoire_drillmaster") {
      if (typeof actions.website_get_repertoire_line === "function") {
        selectedTool = "website_get_repertoire_line";
        toolResult = await this.invokeTool(
          selectedTool,
          { query: prompt },
          { slyData, trace: localTrace, onTrace },
        );
      }
    } else if (specialistName === "prep_scout") {
      if (typeof actions.website_scout_profile === "function") {
        selectedTool = "website_scout_profile";
        toolResult = await this.invokeTool(
          selectedTool,
          { query: prompt },
          { slyData, trace: localTrace, onTrace },
        );
      }
    }

    let answer;
    if (toolResult && toolResult.status === "succeeded") {
      answer = `${specialistName} completed ${selectedTool} in Guest Demo Mode. Review the returned structured result in the drawer.`;
    } else {
      const specialist = this.getAgent(specialistName);
      const roleDesc = specialist?.function?.description || "Vyuham coaching specialist.";
      answer = `[Guest Demo Mode — routed ${frontManName} -> ${specialistName}] ${roleDesc} Connect a BYOK key (default: Mozilla Otari) for full LLM coaching, or mount site-actions.js to run live deterministic coaching tools.`;
    }

    onTrace({ type: "agent.complete", agent: specialistName, mode: "deterministic" });
    return {
      ok: true,
      mode: "deterministic",
      agent: specialistName,
      tool: selectedTool,
      toolResult,
      answer,
      trace: localTrace,
    };
  }

  async #runWithByok({
    prompt,
    apiKey,
    baseUrl,
    model,
    frontManName,
    stepLimit,
    slyData,
    onConfirmWrite,
    onTrace,
    signal,
  }) {
    const frontAgent = this.getAgent(frontManName);
    if (!frontAgent) {
      return { ok: false, mode: "byok", agent: frontManName, answer: "Front agent not found.", trace: [] };
    }

    const systemPrompt = expandInstructions(frontAgent, this.network);
    const availableTools = (frontAgent.tools || []).map((name) => {
      const spec = this.getAgent(name);
      return {
        type: "function",
        function: {
          name,
          description: spec?.function?.description || `Invoke Vyuham tool ${name}`,
          parameters: spec?.function?.parameters || {
            type: "object",
            properties: {},
          },
        },
      };
    });

    const messages = [
      { role: "system", content: systemPrompt },
      { role: "user", content: prompt },
    ];
    const visitedStack = [frontManName];
    const localTrace = [];

    onTrace({ type: "agent.start", agent: frontManName, mode: "byok", model });

    for (let step = 0; step < stepLimit; step += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      const onExternalAbort = () => controller.abort();
      if (signal) signal.addEventListener("abort", onExternalAbort, { once: true });

      let payload;
      try {
        const res = await this.fetchImpl(`${baseUrl}/chat/completions`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${apiKey}`,
          },
          body: JSON.stringify({
            model,
            messages,
            tools: availableTools,
          }),
          signal: controller.signal,
        });
        if (!res.ok) {
          const errText = redactSecrets(await res.text().catch(() => ""), [apiKey]);
          const msg = `LLM router returned HTTP ${res.status}: ${errText.slice(0, 240)}`;
          onTrace({ type: "agent.error", agent: frontManName, error: msg });
          return { ok: false, mode: "byok", agent: frontManName, answer: msg, trace: localTrace };
        }
        payload = await res.json();
      } catch (error) {
        const safeErr = redactSecrets(
          error instanceof Error ? error.message : String(error),
          [apiKey],
        );
        onTrace({ type: "agent.error", agent: frontManName, error: safeErr });
        return {
          ok: false,
          mode: "byok",
          agent: frontManName,
          answer: `BYOK request failed: ${safeErr}`,
          trace: localTrace,
        };
      } finally {
        clearTimeout(timer);
        if (signal) signal.removeEventListener("abort", onExternalAbort);
      }

      const choice = payload?.choices?.[0]?.message;
      if (!choice) {
        return {
          ok: false,
          mode: "byok",
          agent: frontManName,
          answer: "LLM router returned an empty response.",
          trace: localTrace,
        };
      }

      const toolCalls = Array.isArray(choice.tool_calls) ? choice.tool_calls : [];
      if (toolCalls.length === 0) {
        const finalText = redactSecrets(choice.content || "", [apiKey]);
        onTrace({ type: "agent.complete", agent: frontManName, mode: "byok" });
        return {
          ok: true,
          mode: "byok",
          agent: frontManName,
          answer: finalText,
          trace: localTrace,
        };
      }

      messages.push(choice);
      for (const call of toolCalls) {
        const fnName = call?.function?.name || "";
        let parsedArgs = {};
        try {
          parsedArgs = call?.function?.arguments ? JSON.parse(call.function.arguments) : {};
        } catch {
          parsedArgs = {};
        }

        const spec = this.getAgent(fnName);
        if (spec && typeof spec.instructions === "string") {
          if (visitedStack.includes(fnName) || visitedStack.length >= this.maxDepth) {
            const blocked = { status: "blocked", reason: "Cycle or max delegation depth reached." };
            messages.push({
              role: "tool",
              tool_call_id: call.id,
              content: JSON.stringify(blocked),
            });
            continue;
          }
          visitedStack.push(fnName);
          onTrace({ type: "agent.delegate", from: frontManName, to: fnName });
          messages.push({
            role: "tool",
            tool_call_id: call.id,
            content: JSON.stringify({
              status: "delegated",
              agent: fnName,
              guidance: expandInstructions(spec, this.network),
            }),
          });
          visitedStack.pop();
          continue;
        }

        const result = await this.invokeTool(fnName, parsedArgs, {
          onConfirmWrite,
          slyData,
          trace: localTrace,
          onTrace,
          secrets: [apiKey],
        });
        messages.push({
          role: "tool",
          tool_call_id: call.id,
          content: redactSecrets(JSON.stringify(result), [apiKey]),
        });
      }
    }

    onTrace({ type: "agent.stopped", agent: frontManName, reason: "max_steps reached" });
    return {
      ok: false,
      mode: "byok",
      agent: frontManName,
      answer: `Reached max_steps (${stepLimit}) before completing the coaching response.`,
      trace: localTrace,
    };
  }
}

/**
 * Convenience browser entrypoint that loads the published manifest/network and
 * registers a read-safe handle on window.__VYUHUM_AGENT_RUNTIME__.
 */
export async function bootVyuhamRuntime(options = {}) {
  const runtime = new VyuhamAgentRuntime(options);
  await runtime.load();
  if (typeof globalThis.window !== "undefined") {
    globalThis.window.__VYUHUM_AGENT_RUNTIME__ = {
      version: RUNTIME_VERSION,
      runtime,
      listAgents: () => runtime.listAgents().map((a) => ({
        name: a.name,
        description: a.function?.description || "",
      })),
      run: (opts) => runtime.run(opts),
    };
  }
  return runtime;
}
