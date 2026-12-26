/**
 * The models that can be installed on this computer. Each is pinned to one revision, so the same version of the
 * program always downloads the same files and gives the same vectors; a new release may move the pin.
 */
export type ModelKey = "gemma" | "harrier" | "e5";
export interface ModelInfo {
  key: ModelKey; name: string; id: string; revision: string;
  /** Download, MB. */
  mb: number;
  /** Memory the computer should have, GB. */
  ram: number;
  note: string;
  /** Where the vector of a text is: ready in the model's answer, or the mean of its words. */
  pool: "ready" | "mean";
  /**
   * How much of what all pages share is kept before pages are compared. Models put unrelated pages at different
   * closeness (medians 0.45, 0.61 and 0.86 on one site of 260 pages); with this the same closeness means the same.
   */
  shared: number;
}
export const MODELS: Record<ModelKey, ModelInfo> = {
  gemma: { key: "gemma", name: "EmbeddingGemma 300M", id: "onnx-community/embeddinggemma-300m-ONNX", revision: "5090578d9565bb06545b4552f76e6bc2c93e4a66", mb: 330, ram: 2, pool: "ready", shared: 1, note: "the best for English, good in 100 languages" },
  harrier: { key: "harrier", name: "Harrier 270M", id: "onnx-community/harrier-oss-v1-270m-ONNX", revision: "d59c919d0159aea2c19ed7d04288fcdd048d0f9c", mb: 364, ram: 2, pool: "ready", shared: 0.725, note: "sometimes better for Ukrainian and Polish: test it" },
  e5: { key: "e5", name: "E5 small", id: "Xenova/multilingual-e5-small", revision: "761b726dd34fb83930e26aab4e9ac3899aa1fa78", mb: 135, ram: 1, pool: "mean", shared: 0.36, note: "light and fast, less exact. For a small server" },
};
export const MODEL_KEYS = Object.keys(MODELS) as ModelKey[];
export const isModel = (s: string | undefined): s is ModelKey => s !== undefined && Object.hasOwn(MODELS, s);
/** What to take when nobody chose: a small server gets the light one. */
export const defaultModel = (ramBytes: number): ModelKey => (ramBytes < 2.8e9 ? "e5" : "gemma");

const HARRIER_TASK = "Given a web search query, retrieve relevant passages that answer the query";
/** Prompts are written in EmbeddingGemma's form everywhere and rewritten here for a model that was taught another one. */
export function promptFor(k: ModelKey, text: string): string {
  if (k === "gemma") return text;
  const q = /^task: [^|]+? \| query: ([\s\S]*)$/.exec(text);
  if (q) return k === "e5" ? `query: ${q[1]}` : `Instruct: ${HARRIER_TASK}\nQuery: ${q[1]}`;
  const d = /^title: ([\s\S]*?) \| text: ([\s\S]*)$/.exec(text), t = d && d[1]!.trim() !== "none" ? d[1]!.trim() : "";
  if (k === "e5") return `passage: ${d ? (t ? `${t}. ${d[2]}` : d[2]) : text}`;
  return d ? (t ? `${t}\n${d[2]}` : d[2]!) : text;
}

/** Page vectors on the scale the topics and look-alike pages are judged by (ModelInfo.shared). */
export function sameScale(vecs: Float32Array[], shared: number): Float32Array[] {
  if (shared === 1 || !vecs.length) return vecs;
  const mean = new Float64Array(vecs[0]!.length); for (const v of vecs) for (let i = 0; i < v.length; i++) mean[i]! += v[i]! / vecs.length;
  return vecs.map((v) => { const o = Float32Array.from(v, (x, i) => x - (1 - shared) * mean[i]!); let n = 0; for (const x of o) n += x * x; n = Math.sqrt(n) || 1; return o.map((x) => x / n); });
}
