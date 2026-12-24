import { describe, expect, it } from "vitest";
import { AILMENTS, ailmentOf, episodeDays, firstRecheck, isRecheckDue, plantHealth, suggestAilments, SYMPTOMS } from "../src/core/health.js";
import { reminderMessage } from "../src/core/reminder.js";

// SPEC §5.12: the health record's catalogue (written once in the app, offline) and the rules of an episode.

describe("the ailments' catalogue", () => {
  it("is whole: unique ids, known symptoms, remedies, a re-check of 1 to 60 days, the three kinds", () => {
    const ids = AILMENTS.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(AILMENTS.length).toBeGreaterThanOrEqual(15);
    for (const a of AILMENTS) {
      expect(a.id).toMatch(/^[a-z-]+$/);
      expect(a.nom && a.signes && a.causes && a.prevention).toBeTruthy();
      expect(a.symptomes.length).toBeGreaterThan(0);
      for (const s of a.symptomes) expect(SYMPTOMS).toHaveProperty(s);
      expect(a.remedes.length).toBeGreaterThan(0);
      expect(a.revoirJours).toBeGreaterThanOrEqual(1);
      expect(a.revoirJours).toBeLessThanOrEqual(60);
    }
    expect(new Set(AILMENTS.map((a) => a.genre))).toEqual(new Set(["ravageur", "maladie", "culture"]));
    // every symptom leads somewhere
    for (const s of Object.keys(SYMPTOMS)) expect(AILMENTS.some((a) => a.symptomes.includes(s))).toBe(true);
    // a pest that spreads is kept apart; a care mistake does not spread
    expect(ailmentOf("cochenilles-farineuses")?.isoler).toBe(true);
    expect(AILMENTS.filter((a) => a.genre === "culture").every((a) => !a.isoler)).toBe(true);
    expect(ailmentOf("inconnu")).toBeNull();
    expect(ailmentOf(null)).toBeNull();
  });
});

describe("suggestAilments", () => {
  it("ranks the ailments by the symptoms seen, the most telling first", () => {
    expect(suggestAilments([])).toEqual([]);
    expect(suggestAilments(["pas-un-symptome"])).toEqual([]);
    const cotton = suggestAilments(["coton", "collant"]);
    expect(cotton[0]!.ailment.id).toBe("cochenilles-farineuses");
    expect(cotton[0]!.communs).toEqual(["coton", "collant"]);
    expect(suggestAilments(["toile", "taches_claires"])[0]!.ailment.id).toBe("araignees-rouges");
    expect(suggestAilments(["tige_molle", "odeur", "feuilles_molles"])[0]!.ailment.id).toBe("pourriture-racines");
    expect(suggestAilments(["etiolement"])[0]!.ailment.id).toBe("manque-lumiere");
    expect(suggestAilments(["racines_dehors", "terre_seche"])[0]!.ailment.id).toBe("a-l-etroit");
    // five at most, each sharing at least one symptom
    const yellow = suggestAilments(["feuilles_jaunes"]);
    expect(yellow.length).toBe(5);
    for (const s of yellow) expect(s.communs).toEqual(["feuilles_jaunes"]);
  });
});

describe("an episode", () => {
  const e = (o: Partial<{ statut: "en cours" | "guérie"; debut: string; fin: string | null; revoir: string | null; nom: string }> = {}) => ({
    statut: "en cours" as const, debut: "2026-12-01", fin: null, revoir: "2026-12-08", nom: "Thrips", ...o,
  });

  it("is first re-checked after its ailment's days, a week out of the catalogue", () => {
    expect(firstRecheck("araignees-rouges", "2026-12-07")).toBe("2026-12-12");
    expect(firstRecheck(null, "2026-12-07")).toBe("2026-12-14");
    expect(firstRecheck("a-l-etroit", "2026-12-07")).toBe("2027-01-06");
  });

  it("is to re-check once its day has come, while in progress", () => {
    expect(isRecheckDue(e(), "2026-12-07")).toBe(false);
    expect(isRecheckDue(e(), "2026-12-08")).toBe(true);
    expect(isRecheckDue(e(), "2026-12-20")).toBe(true);
    expect(isRecheckDue(e({ revoir: null }), "2026-12-20")).toBe(false);
    expect(isRecheckDue(e({ statut: "guérie", fin: "2026-12-05" }), "2026-12-20")).toBe(false);
  });

  it("lasts from its first day to its healing, or to today", () => {
    expect(episodeDays(e(), "2026-12-07")).toBe(6);
    expect(episodeDays(e({ statut: "guérie", fin: "2026-12-04" }), "2026-12-20")).toBe(3);
  });

  it("makes a plant's health: those in progress, those to re-check, the next re-check", () => {
    expect(plantHealth([], "2026-12-07")).toEqual({ enCours: 0, aRevoir: 0, revoir: null, maux: [] });
    expect(
      plantHealth([e(), e({ nom: "Oïdium", revoir: "2026-12-06" }), e({ nom: "Choc", revoir: null }), e({ nom: "Ancien", statut: "guérie", fin: "2026-12-02", revoir: null })], "2026-12-07"),
    ).toEqual({ enCours: 3, aRevoir: 1, revoir: "2026-12-06", maux: ["Thrips", "Oïdium", "Choc"] });
  });
});

describe("the daily reminder", () => {
  it("adds the re-checks that have come to the round", () => {
    expect(reminderMessage(0, 0)).toBeNull();
    expect(reminderMessage(2)?.body).toBe("Tournée : 2 plantes");
    expect(reminderMessage(1, 1)?.body).toBe("Tournée : 1 plante · 1 soin à revoir");
    expect(reminderMessage(0, 2)?.body).toBe("2 soins à revoir");
  });
});
