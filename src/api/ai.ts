// The Claude features' routes (SPEC §6): whether they are on (GET /api/ai), the identification by photo
// (POST /api/identify) and the diagnosis of a follow-up photo (POST /api/photos/:id/diagnosis). Mounted by createApp
// (./app.ts), after its sign-in middleware. Off without the host's key: a 503 with why.
import type { Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { AiError } from "@hub/web-kit/ai";
import { base64Of, imageBlock, photoType, type Ai, type AiFeature } from "../claude/claude.ts";
import { chatRequest, parseChat } from "../claude/chat.ts";
import { contextText, diagnosisRequest, parseDiagnosis, type Diagnosis } from "../claude/diagnosis.ts";
import { IDENTIFY_INPUT, identifyCall, parseIdentification } from "../claude/identify.ts";
import type { CareEvent } from "../store/store.ts";
import type { Store } from "../store/store.ts";
import type { AppEnv } from "./app.ts";
import { checkPhoto, MAX_PHOTO_BYTES } from "./image.ts";

/** A refusal of a Claude feature: 503 off, 429 the day's cap reached, 502 Claude failed or declined. */
export class AiRefusal extends Error {
  constructor(
    public readonly status: 429 | 502 | 503,
    message: string,
  ) {
    super(message);
  }
}

/** Checks a feature is on and takes one call of the user's daily cap; answers the caller. */
export async function takeCall(store: Store, ai: Ai, c: Context<AppEnv>, feature: AiFeature) {
  if (!ai.ask) throw new AiRefusal(503, `the Claude features are off on this server: ${ai.why}`);
  const day = store.today(c.get("household"));
  if (!(await store.aiUsage.take(c.get("userId"), day, feature, ai.cap))) {
    throw new AiRefusal(429, `the day's ${ai.cap} ${feature} calls are used: try again tomorrow`);
  }
  return ai.ask;
}

/** Calls Claude; a failure of the API (network, 5xx, quota) is a 502, never the server's 500. */
export async function callClaude<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    console.warn("plantes: Claude call failed:", e instanceof Error ? e.message : String(e));
    throw new AiRefusal(502, "Claude did not answer: try again later");
  }
}

export function mountAi(app: Hono<AppEnv>, store: Store, ai: Ai): void {
  app.get("/api/ai", async (c) =>
    c.json({
      enabled: ai.ask !== null,
      why: ai.why,
      cap: ai.cap,
      used: await store.aiUsage.used(c.get("userId"), store.today(c.get("household"))),
    }),
  );

  const photoLimit = bodyLimit({
    maxSize: MAX_PHOTO_BYTES,
    onError: (c) => c.json({ error: `a photo may have ${MAX_PHOTO_BYTES} bytes at most`, field: "body" }, 400),
  });

  app.post("/api/identify", photoLimit, async (c) => {
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    const image = checkPhoto(bytes, c.req.header("content-type"));
    await takeCall(store, ai, c, "identify");
    const kit = ai.identify;
    if (!kit) throw new AiRefusal(503, `the Claude features are off on this server: ${ai.why || "no identification runner"}`);
    // the kit's AI entry (its request checks, the runner); a refusal keeps its own message, any other failure is a 502
    const answer = await callClaude(() =>
      kit.sample(IDENTIFY_INPUT, identifyCall({ mediaType: photoType(image.contentType), data: base64Of(bytes) }), c.get("userId")).catch((e: unknown) => {
        if (e instanceof AiError && e.code === "refused") return null;
        throw e;
      }),
    );
    if (!answer) throw new AiRefusal(502, "Claude declined this photo: type the species by hand");
    return c.json(parseIdentification(answer.text));
  });

  // A follow-up photo read for pests, rot or sunburn (SPEC §6.1): the plant's card and last care as context; the
  // summary kept in the plant's history as a note.
  app.post("/api/photos/:id/diagnosis", async (c) => {
    const h = c.get("household");
    if (!store.photosEnabled) return c.json({ error: "photos are not configured on this host" }, 503);
    const found = await store.getPhoto(h, c.req.param("id"));
    if (!found) return c.json({ error: "no such photo" }, 404);
    const plant = (await store.getPlant(h, found.photo.plantId))!;
    const ask = await takeCall(store, ai, c, "diagnosis");
    const history = ((await store.listEvents(h, plant.id, 8)) ?? []).map(historyLine);
    const context = contextText({ ...plant, history }, found.photo.date);
    const answer = await callClaude(() => ask(diagnosisRequest(ai.models.diagnosis, imageBlock(found.image.bytes, found.image.contentType), context)));
    if (answer.refused) throw new AiRefusal(502, "Claude declined this photo");
    const diagnosis = parseDiagnosis(answer.text);
    const day = store.today(h);
    await store.applyEvents(h, c.get("userId"), [{ ok: true, event: { id: `diag-${crypto.randomUUID()}`, plantId: plant.id, date: day, type: "note", texte: noteOf(diagnosis) } }]);
    return c.json({ photoId: found.photo.id, date: day, ...diagnosis });
  });

  // A chat about one plant (SPEC §6.2): the page sends the conversation; the plant's card, last 20 care events and
  // latest photo are the context; nothing of it is kept on the server.
  app.post("/api/plants/:id/chat", async (c) => {
    const h = c.get("household");
    const turns = parseChat(await c.req.json().catch(() => null));
    const plant = await store.getPlant(h, c.req.param("id"));
    if (!plant) return c.json({ error: "no such plant" }, 404);
    const ask = await takeCall(store, ai, c, "chat");
    const history = ((await store.listEvents(h, plant.id, 20)) ?? []).map(historyLine);
    const context = contextText({ ...plant, history }, store.today(h)).replace(/^Photo du .*$/m, `Aujourd'hui : ${store.today(h)}.`);
    let photo: ReturnType<typeof imageBlock> | null = null;
    if (plant.photoId && store.photosEnabled) {
      const found = await store.getPhoto(h, plant.photoId);
      if (found) photo = imageBlock(found.image.bytes, found.image.contentType);
    }
    const answer = await callClaude(() => ask(chatRequest(ai.models.chat, context, turns, photo)));
    if (answer.refused) throw new AiRefusal(502, "Claude declined this question");
    return c.json({ reply: answer.text.trim() });
  });
}

/** A history line Claude reads: « 2026-12-01 : arrosée (À point) ». */
function historyLine(e: CareEvent): string {
  const what = e.type === "water" ? `arrosée (${e.feedback === "dry" ? "trop sec" : "à point"})` : e.type === "check_wet" ? "vérifiée, encore humide"
    : e.type === "weigh" ? `pesée ${e.poids} g` : e.type === "photo" ? "photo" : `note : ${(e.texte ?? "").slice(0, 120)}`;
  return `${e.date} : ${what}`;
}

/** The note a diagnosis leaves in the plant's history (500 characters at most, as any note). */
export function noteOf(d: Diagnosis): string {
  const head = `Diagnostic (${d.etat})`;
  const what = d.problemes.length ? ` : ${d.problemes.map((p) => p.nom).join(", ")}` : "";
  return `${head}${what}. ${d.resume}`.slice(0, 500).trim();
}
