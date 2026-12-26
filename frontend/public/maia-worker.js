/* Browser Web Worker for Maia Chess ONNX Runtime inference (1100–2200 Elo).
 * Gracefully reports fallback mode when local ONNX model weights are absent.
 */

let activeElo = 1500;
let ortSession = null;

async function tryInitOnnx(elo) {
  activeElo = elo;
  ortSession = null;
  if (typeof self.ort === "undefined" || !self.ort || !self.ort.InferenceSession) {
    return { ok: true, mode: "fallback", elo: activeElo, reason: "onnx-runtime-unavailable" };
  }
  const modelUrl = `/models/maia_${elo}.onnx`;
  try {
    const res = await fetch(modelUrl, { method: "HEAD" });
    if (!res.ok) {
      return { ok: true, mode: "fallback", elo: activeElo, reason: "weights-not-bundled" };
    }
    ortSession = await self.ort.InferenceSession.create(modelUrl, {
      executionProviders: ["wasm"],
    });
    return { ok: true, mode: "onnx", elo: activeElo };
  } catch {
    ortSession = null;
    return { ok: true, mode: "fallback", elo: activeElo, reason: "init-fallback" };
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
