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

/** How a model was taught to be asked. A model that is not known here gets the text alone. */
export type Form = "gemma" | "e5" | "instruct" | "nomic" | "represent" | "plain";
export const FORMS: Record<ModelKey, Form> = { gemma: "gemma", harrier: "instruct", e5: "e5" };
/** The form of a model of another server, by its name: "nomic-embed-text:latest", "intfloat/multilingual-e5-large". */
export function formOf(name: string): Form {
  const n = name.toLowerCase();
  if (/embedding-?gemma/.test(n)) return "gemma";
  if (/harrier|qwen3-embedding|e5-mistral|e5-.*instruct/.test(n)) return "instruct";
  if (/(^|[^a-z0-9])e5([^a-z0-9]|$)/.test(n)) return "e5";
  if (/nomic-embed-text/.test(n)) return "nomic";
  if (/mxbai-embed|bge-(small|base|large)-en/.test(n)) return "represent";
  return "plain";
}
const TASK = "Given a web search query, retrieve relevant passages that answer the query";
/** Prompts are written in EmbeddingGemma's form everywhere and rewritten here for a model that was taught another one. */
export function promptFor(f: Form, text: string): string {
  if (f === "gemma") return text;
  const q = /^task: [^|]+? \| query: ([^]*)$/.exec(text)?.[1];
  if (q !== undefined) return f === "e5" ? `query: ${q}` : f === "instruct" ? `Instruct: ${TASK}\nQuery: ${q}` : f === "nomic" ? `search_query: ${q}` : f === "represent" ? `Represent this sentence for searching relevant passages: ${q}` : q;
  const d = /^title: ([^]*?) \| text: ([^]*)$/.exec(text), t = d && d[1]!.trim() !== "none" ? d[1]!.trim() : "", body = d ? d[2]! : text;
  if (f === "e5") return `passage: ${t ? `${t}. ` : ""}${body}`;
  return `${f === "nomic" ? "search_document: " : ""}${t ? `${t}\n` : ""}${body}`;
}

/** Page vectors on the scale the topics and look-alike pages are judged by (ModelInfo.shared). */
export function sameScale(vecs: Float32Array[], shared: number): Float32Array[] {
  if (shared === 1 || !vecs.length) return vecs;
  const mean = new Float64Array(vecs[0]!.length); for (const v of vecs) for (let i = 0; i < v.length; i++) mean[i]! += v[i]! / vecs.length;
  return vecs.map((v) => { const o = Float32Array.from(v, (x, i) => x - (1 - shared) * mean[i]!); let n = 0; for (const x of o) n += x * x; n = Math.sqrt(n) || 1; return o.map((x) => x / n); });
}
