// A chat with Claude about one plant (SPEC §6.2, wi-plantes-chat): its card, its history and its latest photo as
// context. The conversation is the page's: it sends the turns so far with each question, and the server keeps none.
import type Anthropic from "@anthropic-ai/sdk";
import { InputError, asObject } from "../api/input.ts";
import type { ClaudeRequest } from "./claude.ts";

export const MAX_TURNS = 20;
export const MAX_TURN_CHARS = 2000;

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

/**
 * The conversation the page sends: 1 to 20 turns, each a question or an answer of 2000 characters at most, alternating
 * and ending with the question to answer.
 */
export function parseChat(body: unknown): ChatTurn[] {
  const turns = asObject(body).messages;
  if (!Array.isArray(turns) || turns.length < 1 || turns.length > MAX_TURNS) {
    throw new InputError("messages", `messages must be 1 to ${MAX_TURNS} turns`);
  }
  const out = turns.map((t, i): ChatTurn => {
    const o = asObject(t, `messages[${i}]`);
    const role = i % 2 === 0 ? "user" : "assistant";
    if (o.role !== role) throw new InputError(`messages[${i}].role`, `turn ${i} must be the ${role}'s`);
    if (typeof o.content !== "string" || !o.content.trim() || o.content.length > MAX_TURN_CHARS) {
      throw new InputError(`messages[${i}].content`, `a turn is text of 1 to ${MAX_TURN_CHARS} characters`);
    }
    return { role, content: o.content.trim() };
  });
  if (out[out.length - 1]!.role !== "user") throw new InputError("messages", "the last turn must be the question");
  return out;
}

const SYSTEM = `Tu es un jardinier expert des plantes d'intérieur. Tu réponds en français, brièvement (quelques phrases), à la personne qui s'occupe de la plante décrite ci-dessous, en t'appuyant sur sa fiche, son historique et sa dernière photo quand elle est jointe.
L'app Plantes fixe l'arrosage par des vérifications : « Trop sec » raccourcit l'intervalle, « Encore humide » l'allonge ; conseille d'utiliser ces réponses plutôt qu'un calendrier fixe. Si une question sort du soin des plantes, dis-le simplement. Pour une plante toxique, rappelle de la garder hors de portée des animaux.`;

/**
 * The request: the plant's context in the system prompt, its latest photo (when there is one) before the first
 * question, then the turns. Effort low: a conversation, answered quickly.
 */
export function chatRequest(model: string, context: string, turns: ChatTurn[], photo: Anthropic.Beta.BetaImageBlockParam | null): ClaudeRequest {
  const messages: Anthropic.Beta.BetaMessageParam[] = turns.map((t, i) =>
    i === 0 && photo ? { role: "user", content: [photo, { type: "text", text: t.content }] } : { role: t.role, content: t.content },
  );
  return { model, system: `${SYSTEM}\n\n${context}`, messages, effort: "low", maxTokens: 2000 };
}
