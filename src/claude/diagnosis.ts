// Disease diagnosis by photo (SPEC §6.1, wi-plantes-diagnosis): a follow-up photo read by Claude for pests, rot,
// sunburn and the rest, with what to do; the plant's card and recent care as context. The answer is checked before the
// page sees it.
import type Anthropic from "@anthropic-ai/sdk";
import { AILMENTS, ailmentOf } from "../core/health.js";
import type { ClaudeRequest } from "./claude.ts";

export type Etat = "saine" | "à surveiller" | "malade";

/** The checked diagnosis the API answers; each problem's `mal` is the health record's ailment (SPEC §5.12), or null. */
export interface Diagnosis {
  etat: Etat;
  problemes: { nom: string; confiance: number; signes: string; mal: string | null }[];
  aFaire: string[];
  resume: string;
}

export const DIAGNOSIS_SCHEMA = {
  type: "object",
  properties: {
    etat: { type: "string", enum: ["saine", "à surveiller", "malade"] },
    problemes: {
      type: "array",
      items: {
        type: "object",
        properties: {
          nom: { type: "string" },
          confiance: { type: "number" },
          signes: { type: "string" },
          // the catalogue's ailment it is, "" when none fits
          mal: { type: "string", enum: ["", ...AILMENTS.map((a) => a.id)] },
        },
        required: ["nom", "confiance", "signes", "mal"],
        additionalProperties: false,
      },
    },
    a_faire: { type: "array", items: { type: "string" } },
    resume: { type: "string" },
  },
  required: ["etat", "problemes", "a_faire", "resume"],
  additionalProperties: false,
} as const;

export const DIAGNOSIS_PROMPT = `Tu examines la photo de suivi d'une plante d'intérieur pour y chercher un problème : ravageurs (cochenilles, araignées rouges, thrips, pucerons…), pourriture des racines ou du collet, brûlure du soleil, excès ou manque d'eau, carence, maladie des feuilles.
Réponds en JSON : "etat" ("saine", "à surveiller" ou "malade"), "problemes" (au plus 3, du plus probable au moins probable, chacun avec "nom", "confiance" entre 0 et 1 et "signes" : ce que tu vois sur la photo qui le montre, et "mal" : l'identifiant du carnet de santé qui lui correspond, ou "" si aucun ne convient), "a_faire" (au plus 5 gestes concrets, dans l'ordre), "resume" (une phrase).
N'invente rien que la photo ne montre pas : si elle est floue ou ne montre pas assez la plante, dis-le dans "resume" et laisse "problemes" vide. Tu n'es pas un vétérinaire ni un médecin : pour une plante toxique, rappelle de la garder hors de portée des animaux.
Les maux du carnet de santé (identifiant : nom) : ${AILMENTS.map((a) => `${a.id} : ${a.nom}`).join(" ; ")}.`;

const str = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");

/**
 * Checks an answer against the contract: a state of the three (« à surveiller » when missing), three problems at most
 * with a name, confidence brought to 0..1, five steps at most, a one-line summary; a text that is not that JSON is a
 * diagnosis « à surveiller » that says so.
 */
export function parseDiagnosis(text: string): Diagnosis {
  let raw: unknown;
  try {
    const m = /\{[\s\S]*\}/.exec(text);
    raw = m ? JSON.parse(m[0]) : null;
  } catch {
    raw = null;
  }
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : null;
  if (!o) return { etat: "à surveiller", problemes: [], aFaire: [], resume: "Diagnostic illisible : réessaie avec une photo plus nette." };
  const etat: Etat = o.etat === "saine" || o.etat === "malade" || o.etat === "à surveiller" ? o.etat : "à surveiller";
  const problemes = (Array.isArray(o.problemes) ? o.problemes : [])
    .flatMap((p) => {
      if (!p || typeof p !== "object") return [];
      const x = p as Record<string, unknown>;
      const nom = str(x.nom, 80);
      if (!nom) return [];
      const c = Number(x.confiance);
      const mal = typeof x.mal === "string" && ailmentOf(x.mal) ? x.mal : null;
      return [{ nom, confiance: Number.isFinite(c) ? Math.min(1, Math.max(0, c)) : 0, signes: str(x.signes, 300), mal }];
    })
    .slice(0, 3);
  const aFaire = (Array.isArray(o.a_faire) ? o.a_faire : []).map((s) => str(s, 200)).filter(Boolean).slice(0, 5);
  return { etat, problemes, aFaire, resume: str(o.resume, 300) };
}

/** The plant as context: its card and its last care, a few lines in French. */
export interface PlantContext {
  nom: string;
  espece: string;
  latin: string;
  piece: string;
  lumiere: string;
  pot: { d: number; mat: string; drain: boolean };
  interval: number;
  lastWater: string | null;
  toxique: boolean | null;
  history: string[];
}

export function contextText(p: PlantContext, photoDay: string): string {
  return [
    `Plante : ${p.nom}${p.espece ? `, ${p.espece}` : ""}${p.latin ? ` (${p.latin})` : ""}.`,
    `Pièce : ${p.piece || "inconnue"}, lumière ${p.lumiere}. Pot de ${p.pot.d} cm en ${p.pot.mat}${p.pot.drain ? "" : ", sans trou de drainage"}.`,
    `Vérifiée tous les ${p.interval} jours ; dernier arrosage : ${p.lastWater ?? "jamais noté"}.${p.toxique === true ? " Toxique pour les animaux." : ""}`,
    `Photo du ${photoDay}.`,
    p.history.length ? `Derniers soins : ${p.history.join(" ; ")}.` : "",
  ].filter(Boolean).join("\n");
}

/** The request for one photo of a plant. */
export function diagnosisRequest(model: string, image: Anthropic.Beta.BetaImageBlockParam, context: string): ClaudeRequest {
  return {
    model,
    system: "Tu es un jardinier expert des plantes d'intérieur et de leurs maladies. Tu réponds en français, prudemment.",
    messages: [{ role: "user", content: [image, { type: "text", text: `${context}\n\n${DIAGNOSIS_PROMPT}` }] }],
    schema: DIAGNOSIS_SCHEMA,
    // a judgement on signs that may be faint: more effort than the identification
    effort: "medium",
    maxTokens: 4000,
  };
}
