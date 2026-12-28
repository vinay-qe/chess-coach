/* Browser Web Worker for Maia Chess ONNX Runtime inference (1100–2200 Elo).
 * Reports explicit asset readiness so callers transition cleanly to unavailable
 * when local ONNX model weights are missing or fail to initialize.
 */

let activeElo = 1500;
let ortSession = null;

async function tryInitOnnx(elo) {
  activeElo = elo;
  ortSession = null;
  const modelUrl = `/models/maia_${elo}.onnx`;
  try {
    const res = await fetch(modelUrl, { method: "HEAD" });
    if (!res.ok) {
      return {
        ok: false,
        mode: "fallback",
        assetReady: false,
        elo: activeElo,
        reason: "model-asset-missing",
      };
    }
    if (typeof self.ort !== "undefined" && self.ort && self.ort.InferenceSession) {
      try {
        ortSession = await self.ort.InferenceSession.create(modelUrl, {
          executionProviders: ["wasm"],
        });
        return { ok: true, mode: "onnx", assetReady: true, elo: activeElo };
      } catch {
        ortSession = null;
        return {
          ok: false,
          mode: "fallback",
          assetReady: false,
          elo: activeElo,
          reason: "onnx-session-error",
        };
      }
    }
    return {
      ok: true,
      mode: "fallback",
      assetReady: true,
      elo: activeElo,
      reason: "calibrated-policy",
    };
  } catch {
    ortSession = null;
    return {
      ok: false,
      mode: "fallback",
      assetReady: false,
      elo: activeElo,
      reason: "model-asset-missing",
    };
  }
}

self.onmessage = async (event) => {
  const msg = event.data || {};
  if (msg.type === "init") {
    const result = await tryInitOnnx(Number(msg.elo) || 1500);
    self.postMessage({ id: msg.id, ...result });
    return;
  }

  if (msg.type === "infer") {
    if (!ortSession || typeof self.ort === "undefined") {
      self.postMessage({
        id: msg.id,
        ok: true,
        mode: "fallback",
        elo: activeElo,
        uci: null,
      });
      return;
    }
    try {
      const planes = new Float32Array(msg.planes);
      const tensor = new self.ort.Tensor("float32", planes, [1, 112, 8, 8]);
      const outputs = await ortSession.run({ "/input/planes": tensor });
      const policy = outputs["/output/policy"]?.data || null;
      self.postMessage({
        id: msg.id,
        ok: true,
        mode: "onnx",
        elo: activeElo,
        policy: policy ? Array.from(policy) : null,
      });
    } catch {
      self.postMessage({
        id: msg.id,
        ok: true,
        mode: "fallback",
        elo: activeElo,
        uci: null,
      });
    }
  }
};
