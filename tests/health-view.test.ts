import { describe, expect, it } from "vitest";
import { ailmentOf, KIND_LABEL, suggestAilments, SYMPTOMS } from "../src/core/health.js";
// The page's modules are plain JavaScript, served as they are (not type-checked: these tests check them).
import { ailmentHtml, diagnosisEpisodeButtons, episodeHtml, episodeLine, openEpisodesHtml, santeTag, suggestionsHtml, symptomChips } from "../web/health-view.js";

// SPEC §5.12: the health record's pieces of page, from data to HTML.

const DAY = "2026-12-07";
const episode = (o: Record<string, unknown> = {}) => ({
  id: "ep-1", plantId: "p-1", mal: "thrips", nom: "Thrips", statut: "en cours", debut: "2026-12-01", fin: null, revoir: "2026-12-10", source: "manuel", photoId: null, notes: [], ...o,
});

describe("the health record's page", () => {
  it("tags a tile: in care, to re-check, nothing", () => {
    expect(santeTag({ sante: { enCours: 0, aRevoir: 0 } })).toBe("");
    expect(santeTag({})).toBe("");
    expect(santeTag({ sante: { enCours: 1, aRevoir: 0 } })).toBe("en soin");
    expect(santeTag({ sante: { enCours: 2, aRevoir: 1 } })).toBe("soin à revoir");
  });

  it("says an episode's days and its re-check", () => {
    expect(episodeLine(episode(), DAY)).toBe("depuis le mar. 1 déc. (J+6) · à revoir le jeu. 10 déc.");
    expect(episodeLine(episode({ revoir: "2026-12-07" }), DAY)).toContain("<b>à revoir aujourd’hui</b>");
    expect(episodeLine(episode({ revoir: null }), DAY)).toContain("pas de date pour le revoir");
    expect(episodeLine(episode({ statut: "guérie", fin: "2026-12-04" }), DAY)).toBe("du mar. 1 déc. au ven. 4 déc. (3 jours)");
  });

  it("draws an episode in progress with its ailment's sheet and its actions, a healed one with « Reprendre »", () => {
    const html = episodeHtml(episode({ notes: [{ date: DAY, texte: "Douche <tiède>", userName: "Alice" }] }), DAY, { ailment: ailmentOf("thrips"), kinds: KIND_LABEL, symptoms: SYMPTOMS });
    expect(html).toContain("Douche &lt;tiède&gt; · Alice");
    expect(html).toContain('data-a="hlFollow"');
    expect(html).toContain('data-a="hlHeal"');
    expect(html).toContain("Remèdes");
    const healed = episodeHtml(episode({ statut: "guérie", fin: "2026-12-04" }), DAY);
    expect(healed).toContain('data-a="hlReopen"');
    expect(healed).not.toContain("hlFollow");
  });

  it("draws the catalogue's sheet, the symptoms to tick and the suggestions", () => {
    const sheet = ailmentHtml(ailmentOf("cochenilles-farineuses"), { kinds: KIND_LABEL, symptoms: SYMPTOMS });
    expect(sheet).toContain("Cochenilles farineuses");
    expect(sheet).toContain("Ravageur · contagieux");
    expect(sheet).toContain(SYMPTOMS.coton);
    expect(ailmentHtml(null)).toBe("");
    expect(symptomChips(SYMPTOMS, ["coton"])).toContain('class="chip on" data-a="hlSym" data-s="coton" aria-pressed="true"');
    expect(suggestionsHtml([], [])).toMatch(/Coche ce que tu vois/);
    expect(suggestionsHtml([], ["coton"])).toMatch(/nom libre/);
    expect(suggestionsHtml(suggestAilments(["coton", "collant"]), ["coton", "collant"])).toContain('data-m="cochenilles-farineuses"');
  });

  it("lists the household's episodes in progress, and opens one from a diagnosis's known problem", () => {
    expect(openEpisodesHtml([], DAY)).toMatch(/Aucun soin en cours/);
    expect(openEpisodesHtml([{ ...episode(), plante: "Fougère" }], DAY)).toContain('<b>Fougère</b> · Thrips');
    const d = { problemes: [{ nom: "Thrips", mal: "thrips" }, { nom: "Autre", mal: null }] };
    const buttons = diagnosisEpisodeButtons(d, "ph-1");
    expect(buttons).toContain('data-a="hlFromDiag" data-m="thrips" data-ph="ph-1"');
    expect(buttons).not.toContain("Autre");
    expect(diagnosisEpisodeButtons({ problemes: [{ nom: "x", mal: null }] }, "ph-1")).toBe("");
  });
});
