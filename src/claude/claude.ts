// Plantes and the Claude API (SPEC §6, ADR « identification and photos »): the server alone calls it, with the host's
// key (ANTHROPIC_API_KEY, a secret the owner adds himself; never on the client nor in the repo). Each feature (the
// identification, the diagnosis, the chat) is off with a clear message when the key is absent. The app depends on
// `AskClaude`, so the tests give it a fake and spend nothing.
import Anthropic from "@anthropic-ai/sdk";
import { apiRunner, createAi, type Ai as KitAi, type AiRunner } from "@hub/web-kit/ai";

/** The default model: the current Opus. A setting per feature overrides it (PLANTES_ID_MODEL…). */
export const DEFAULT_MODEL = "claude-opus-5-5";
/** How many calls a user may make a day, per feature, unless PLANTES_AI_DAILY_CAP says otherwise. */
export const DEFAULT_DAILY_CAP = 20;

export type AiFeature = "identify" | "diagnosis" | "chat";
export type Effort = "low" | "medium" | "high";

export interface ClaudeRequest {
  model: string;
  system: string;
  messages: Anthropic.Beta.BetaMessageParam[];
  /** A JSON schema the answer follows (structured outputs); none: free text. */
  schema?: Record<string, unknown>;
  effort: Effort;
  maxTokens: number;
}

/** What came back: its text, or a refusal (the model declined, fallbacks included). */
export type ClaudeAnswer = { refused: false; text: string } | { refused: true; text: "" };

export type AskClaude = (r: ClaudeRequest) => Promise<ClaudeAnswer>;

/**
 * The Claude features as the API sees them: the caller (null: off, with `why`), the identification's entry (the hub
 * kit's AI entry, wi-brain-hub-kit-migrate-apps), each feature's model, the daily cap.
 */
export interface Ai {
  ask: AskClaude | null;
  /** The identification by photo, on the kit's AI entry; null when the features are off. */
  identify: KitAi | null;
  why: string;
  models: Record<AiFeature, string>;
  cap: number;
}

/** The official SDK's client behind `AskClaude`: a refusal falls back server-side to the model the API picks. */
export function sdkClaude(apiKey: string, { timeoutMs = 90_000 }: { timeoutMs?: number } = {}): AskClaude {
  const client = new Anthropic({ apiKey, maxRetries: 2, timeout: timeoutMs });
  return async (r) => {
    const res = await client.beta.messages.create({
      model: r.model,
      max_tokens: r.maxTokens,
      system: r.system,
      messages: r.messages,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: r.effort, ...(r.schema && { format: { type: "json_schema" as const, schema: r.schema } }) },
    });
    if (res.stop_reason === "refusal") return { refused: true, text: "" };
    const text = res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
    return { refused: false, text };
  };
}

/**
 * The identification's runner: the kit's Claude API runner with the host's key, the identify model as its complex
 * tier, 2000 tokens. `fetch` replaces the network (the tests).
 */
export function identifyRunner(apiKey: string, model: string, fetch?: typeof globalThis.fetch): AiRunner {
  return apiRunner({ apiKey, models: { complex: model }, maxTokens: 2000, ...(fetch && { fetch }) });
}

/** The kit's AI entry over a runner, without its cap: Plantes counts each feature's calls per local day itself. */
export const identifyEntry = (runner: AiRunner): KitAi => createAi({ runner });

const MODEL = /^[a-z0-9][a-z0-9.@:_-]{2,80}$/i;

/**
 * The Claude features from the environment: on with ANTHROPIC_API_KEY (its value goes to the SDK only, never logged),
 * each feature's model (PLANTES_ID_MODEL, PLANTES_DIAG_MODEL, PLANTES_CHAT_MODEL; the current Opus by default) and
 * the daily cap per user and feature (PLANTES_AI_DAILY_CAP, 20). `ask` replaces the SDK and `runner` the
 * identification's runner (the tests).
 */
export function aiFrom(env: Record<string, string | undefined>, ask?: AskClaude, runner?: AiRunner): Ai {
  const model = (name: string) => {
    const v = env[name];
    if (v === undefined || v === "") return DEFAULT_MODEL;
    if (!MODEL.test(v)) throw new Error(`plantes: ${name} must be a model id such as ${DEFAULT_MODEL}, not ${v}`);
    return v;
  };
  const capRaw = env.PLANTES_AI_DAILY_CAP;
  const cap = capRaw === undefined || capRaw === "" ? DEFAULT_DAILY_CAP : Number(capRaw);
  if (!Number.isInteger(cap) || cap < 0 || cap > 1000) throw new Error(`plantes: PLANTES_AI_DAILY_CAP must be 0 to 1000, not ${capRaw}`);
  const models = { identify: model("PLANTES_ID_MODEL"), diagnosis: model("PLANTES_DIAG_MODEL"), chat: model("PLANTES_CHAT_MODEL") };
  const key = env.ANTHROPIC_API_KEY;
  if (ask) return { ask, identify: runner ? identifyEntry(runner) : null, why: "", models, cap };
  if (!key) return { ask: null, identify: null, why: "ANTHROPIC_API_KEY is not set on this server", models, cap };
  return { ask: sdkClaude(key), identify: identifyEntry(identifyRunner(key, models.identify)), why: "", models, cap };
}

/** The Claude features off, for an app without them (the tests of the rest). */
export const aiOff = (why = "ANTHROPIC_API_KEY is not set on this server"): Ai => ({
  ask: null,
  identify: null,
  why,
  models: { identify: DEFAULT_MODEL, diagnosis: DEFAULT_MODEL, chat: DEFAULT_MODEL },
  cap: DEFAULT_DAILY_CAP,
});

/** The bytes in base64. */
export function base64Of(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** A JPEG or WebP's media type, as the API names it. */
export const photoType = (contentType: string) => (contentType === "image/webp" ? "image/webp" : "image/jpeg");

/** A JPEG or WebP as an image block for the Messages API. */
export function imageBlock(bytes: Uint8Array, contentType: string): Anthropic.Beta.BetaImageBlockParam {
  return { type: "image", source: { type: "base64", media_type: photoType(contentType), data: base64Of(bytes) } };
}
