// Identification by photo (SPEC §6, wi-plantes-identify): the prototype's prompt and JSON contract, sent with the
// client-resized photo through the hub kit's AI entry (@hub/web-kit/ai, hub-apps ADR-027); the answer is checked
// against its shape before the page sees it.
import type { SampleCallOptions } from "@hub/web-kit/ai";
import type { Light } from "../core/care.js";

/** The prototype's prompt (docs/prototype/index.html), in French as the app. */
export const IDENTIFY_PROMPT = `Tu identifies une plante d'intérieur sur la photo jointe. Réponds uniquement en JSON, sans texte autour :
{"candidats":[{"espece":"nom commun en français","latin":"nom botanique","confiance":0.0}],"arrosage_jours":7,"lumiere":"faible|moyenne|forte","toxique_animaux":true,"conseil":"une phrase de soin, en français"}
Au plus 3 candidats, du plus probable au moins probable, confiance entre 0 et 1. arrosage_jours = nombre typique de jours entre deux arrosages en intérieur pendant la saison de pousse. Si la photo ne montre pas de plante, renvoie "candidats":[].`;

/** The checked identification the API answers. */
export interface Identification {
  candidats: { espece: string; latin: string; confiance: number }[];
  /** typical days between waterings, 1 to 40, or null (the initial interval then starts from 7, SPEC §3.3) */
  arrosageJours: number | null;
  lumiere: Light | null;
  toxique: boolean | null;
  conseil: string;
}

const str = (v: unknown, max: number): string => (typeof v === "string" ? v.trim().slice(0, max) : "");

/**
 * Checks an answer against the contract: at most three candidates with a species, confidence brought to 0..1;
 * waterings 1 to 40 days or none; a light of the three; toxicity a boolean or unknown; advice 300 characters. A text
 * that is not that JSON gives no candidate (the species is then typed by hand).
 */
export function parseIdentification(text: string): Identification {
  let raw: unknown;
  try {
    // a fenced or wrapped answer: the JSON object it holds
    const m = /\{[\s\S]*\}/.exec(text);
    raw = m ? JSON.parse(m[0]) : null;
  } catch {
    raw = null;
  }
  const o = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const candidats = (Array.isArray(o.candidats) ? o.candidats : [])
    .flatMap((c) => {
      if (!c || typeof c !== "object") return [];
      const x = c as Record<string, unknown>;
      const espece = str(x.espece, 100);
      if (!espece) return [];
      const conf = Number(x.confiance);
      return [{ espece, latin: str(x.latin, 100), confiance: Number.isFinite(conf) ? Math.min(1, Math.max(0, conf)) : 0 }];
    })
    .slice(0, 3);
  const days = Number(o.arrosage_jours);
  const lumiere = o.lumiere === "faible" || o.lumiere === "moyenne" || o.lumiere === "forte" ? o.lumiere : null;
  return {
    candidats,
    arrosageJours: Number.isFinite(days) && days >= 1 && days <= 40 ? Math.round(days) : null,
    lumiere,
    toxique: typeof o.toxique_animaux === "boolean" ? o.toxique_animaux : null,
    conseil: str(o.conseil, 300),
  };
}

/** Who answers: a botanist, in French. */
export const IDENTIFY_ROLE = "Tu es un botaniste qui aide à entretenir des plantes d'intérieur. Tu réponds en français.";

/** The prompt of one photo: the role, then the prototype's prompt. */
export const IDENTIFY_INPUT = `${IDENTIFY_ROLE}\n\n${IDENTIFY_PROMPT}`;

/**
 * The kit's call for one photo: the complex tier (the identify model, PLANTES_ID_MODEL), a low effort (a recognition
 * from a photo: enough, and the cheapest), the photo as the call's image.
 */
export function identifyCall(photo: { mediaType: string; data: string }): SampleCallOptions {
  return { modelTier: "complex", effort: "low", images: [photo] };
}
