export interface EmbeddingProvider {
  readonly modelId: string;
  readonly dimensions: number;
  embed(text: string, signal?: AbortSignal): Promise<number[]>;
}
export function validateEmbedding(value: unknown, dimensions: number): number[] {
  if (!Array.isArray(value) || value.length !== dimensions || !value.every(v => typeof v === "number" && Number.isFinite(v)) || !value.some(v => v !== 0)) {
    throw new Error(`Embedding must contain ${dimensions} finite numbers and have nonzero norm`);
  }
  return value;
}
export class OpenAICompatibleEmbeddings implements EmbeddingProvider {
  readonly modelId: string;
  readonly dimensions: number;
  constructor(private readonly config: { baseUrl: string; model: string; dimensions: number; apiKey?: string }) {
    if (!Number.isInteger(config.dimensions) || config.dimensions < 1 || config.dimensions > 16000) throw new Error("Invalid embedding dimensions");
    const url=new URL(config.baseUrl);
    if (!["http:","https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error("Embedding base URL must be HTTP(S), with credentials supplied through MEMORY_EMBEDDING_API_KEY");
    this.dimensions = config.dimensions;
    // Different servers can host different weights under the same model alias.
    this.modelId = `${config.baseUrl.replace(/\/+$/, "")}#${config.model}`;
  }
  async embed(text: string, signal?: AbortSignal): Promise<number[]> {
    const response = await fetch(`${this.config.baseUrl.replace(/\/+$/, "")}/embeddings`, {
      method: "POST", headers: { "content-type": "application/json", ...(this.config.apiKey ? { authorization: `Bearer ${this.config.apiKey}` } : {}) },
      body: JSON.stringify({ model: this.config.model, input: text, encoding_format: "float" }),
      signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(10_000)]) : AbortSignal.timeout(10_000)
    });
    if (!response.ok) throw new Error(`Embedding endpoint returned HTTP ${response.status}`);
    const body = await response.json() as { data?: Array<{ embedding?: unknown }> };
    return validateEmbedding(body.data?.[0]?.embedding, this.dimensions);
  }
}
