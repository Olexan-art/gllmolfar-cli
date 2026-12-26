import { totalmem } from "node:os";
import { formOf, FORMS, MODELS, promptFor, type Form, type ModelKey } from "./models.js";

/** What turns texts into vectors: a model on this computer, a local model server, or a paid service with the person's key. */
export interface Embedder {
  readonly model: string;
  /** Texts asked for at once. */
  readonly batch: number;
  /** How the texts are put to a model of another server; part of what makes two vectors comparable. */
  readonly form?: Form;
  embed(texts: string[]): Promise<Float32Array[]>;
  dispose?(): Promise<void>;
}

export interface LoadProgress { status: string; file?: string; loaded?: number; total?: number }

function normalized(v: ArrayLike<number>): Float32Array {
  const out = Float32Array.from(v);
  let n = 0; for (const x of out) n += x * x;
  n = Math.sqrt(n) || 1;
  for (let i = 0; i < out.length; i++) out[i] /= n;
  return out;
}

/** A model of the list (models.ts) on this computer's processor, through ONNX Runtime. `lib` is the module of the installed part. */
export class LocalEmbedder implements Embedder {
  readonly model: string;
  readonly batch = 8;
  private loading: Promise<{ tokenizer: any; model: any }> | null = null;
  constructor(private readonly o: { key: ModelKey; lib: () => Promise<any>; cacheDir: string; threads?: number; maxTokens?: number; onLoad?: (p: LoadProgress) => void }) { const m = MODELS[o.key]; this.model = `${m.id}@${m.revision.slice(0, 7)}`; }

  load(): Promise<{ tokenizer: any; model: any }> {
    return (this.loading ??= (async () => {
      const tf = await this.o.lib();
      tf.env.cacheDir = this.o.cacheDir;
      const { id, revision } = MODELS[this.o.key];
      const progress_callback = (p: any) => this.o.onLoad?.({ status: p.status, file: p.file, loaded: p.loaded, total: p.total });
      const tokenizer = await tf.AutoTokenizer.from_pretrained(id, { revision, progress_callback });
      // the runtime's memory arena is worth about four times the speed on Linux and costs about 1 GB, so only a small computer goes without it
      const roomy = totalmem() > 3.5e9, session_options = { ...(this.o.threads ? { intraOpNumThreads: this.o.threads, interOpNumThreads: 1 } : {}), enableCpuMemArena: roomy, enableMemPattern: roomy };
      const model = await tf.AutoModel.from_pretrained(id, { revision, dtype: "q8", device: "cpu", session_options, progress_callback });
      return { tokenizer, model };
    })().catch((e) => { this.loading = null; throw e; }));
  }

  async embed(texts: string[]): Promise<Float32Array[]> {
    if (!texts.length) return [];
    const { tokenizer, model } = await this.load();
    const inputs = await tokenizer(texts.map((t) => promptFor(FORMS[this.o.key], t)), { padding: true, truncation: true, max_length: this.o.maxTokens ?? 512 }), out = await model(inputs);
    if (MODELS[this.o.key].pool === "mean") {
      const h = out.last_hidden_state, [n, len, d] = h.dims as [number, number, number], mask = inputs.attention_mask.data;
      return Array.from({ length: n }, (_, i) => { const v = new Float32Array(d); for (let t = 0; t < len; t++) if (Number(mask[i * len + t])) for (let j = 0, at = (i * len + t) * d; j < d; j++) v[j]! += h.data[at + j]; return normalized(v); });
    }
    const { sentence_embedding } = out;
    const [n, d] = sentence_embedding.dims as number[];
    return Array.from({ length: n! }, (_, i) => normalized(sentence_embedding.data.subarray(i * d!, (i + 1) * d!)));
  }
  async dispose() { if (this.loading) await (await this.loading).model.dispose?.(); }
}

/** Any server that speaks the OpenAI embeddings call: Ollama, LM Studio, OpenRouter. */
export class HttpEmbedder implements Embedder {
  readonly batch = 32;
  readonly form: Form;
  constructor(readonly model: string, private readonly base: string, private readonly key?: string) { this.form = formOf(model); }
  async embed(texts: string[]): Promise<Float32Array[]> {
    const res = await fetch(`${this.base}/embeddings`, {
      method: "POST", signal: AbortSignal.timeout(120_000), body: JSON.stringify({ model: this.model, input: texts.map((t) => promptFor(this.form, t)) }),
      headers: { "content-type": "application/json", ...(this.key ? { authorization: `Bearer ${this.key}` } : {}) },
    });
    const body: any = await res.json().catch(() => null);
    if (!res.ok || !Array.isArray(body?.data)) throw new Error(`${new URL(this.base).host} answered ${res.status}: ${body?.error?.message ?? body?.error ?? "no vectors in the answer"}`);
    if (body.data.length !== texts.length) throw new Error(`${new URL(this.base).host} returned ${body.data.length} vectors for ${texts.length} texts`);
    return [...body.data].sort((a, b) => a.index - b.index).map((x) => normalized(x.embedding));
  }
}
