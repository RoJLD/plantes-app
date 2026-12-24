import { describe, expect, it } from "vitest";
import * as care from "../src/core/care.js";
import { todayIn } from "../src/core/days.js";
// The page's modules are plain JavaScript, served as they are (not type-checked: these tests check them).
import { aiFailure, chatHtml, chatWindow, diagnosisHtml, householdHtml, identifyFailure, identifyHtml, invitationToken, joinHtml, newPlantFromIdentification, readingLine, repotView } from "../web/logic.js";
import { checkToast, collectionView, coursesText, dayDiff, stockGroups, stockLine, esc, eventId, eventLine, fmtDay, gaugeView, intervalNote, kind, plantSvg, rooms, roundView, seasonLine, summary, whenLabel } from "../web/logic.js";
import { ApiError, createApi } from "../web/api.js";
import { b64urlToBuf, bufToB64url, creationOptions, deviceLabel } from "../web/passkey.js";
import { localApp, memoryDb } from "./helpers.ts";

const TODAY = "2026-12-07";
const plant = (o: Record<string, unknown> = {}) => ({
  id: "p1", nom: "Gérard", espece: "Monstera", latin: "Monstera deliciosa", piece: "Salon", lumiere: "moyenne",
  pot: { d: 21, mat: "plastique", drain: true }, interval: 8, lastWater: "2026-11-29", lastCheck: "2026-11-29", nextCheck: TODAY,
  poidsSec: null, poidsPlein: null, lastWeighing: null, ml: 1110, eau: { level: 0.17, source: "estimé" }, due: true, sample: false, ...o,
});

describe("the page's logic", () => {
  it("says when the next check is, in calendar days", () => {
    expect(whenLabel(TODAY, TODAY)).toBe("À vérifier aujourd’hui");
    expect(whenLabel("2026-12-01", TODAY)).toBe("À vérifier aujourd’hui");
    expect(whenLabel("2026-12-08", TODAY)).toBe("Vérif demain");
    expect(whenLabel("2026-12-12", TODAY)).toBe("Vérif dans 5 j");
    expect(dayDiff("2026-03-28", "2026-03-30")).toBe(2);
    expect(fmtDay("2026-12-07")).toMatch(/lun\.? 7 déc\.?/);
  });

  it("sums up the collection and builds the round, the next plant when none is due", () => {
    const a = plant();
    const b = plant({ id: "p2", nom: "Lianne", piece: "Cuisine", nextCheck: "2026-12-10", due: false });
    expect(summary([a, b])).toBe("2 plantes · 1 à vérifier aujourd’hui");
    expect(summary([])).toBe("Aucune plante pour l’instant");
    expect(roundView([b, a]).due.map((p: { id: string }) => p.id)).toEqual(["p1"]);
    expect(roundView([b]).next.id).toBe("p2");
    expect(rooms([a, b, plant({ piece: "" })])).toEqual(["Cuisine", "Salon"]);
    expect(collectionView([b, a], "Cuisine").map((p: { id: string }) => p.id)).toEqual(["p2"]);
    expect(collectionView([b, a], "").map((p: { id: string }) => p.id)).toEqual(["p1", "p2"]);
  });

  it("shows the gauge low under 25 %, the history's lines and the toasts", () => {
    expect(gaugeView({ level: 0.24, source: "pesée" })).toEqual({ pct: 24, low: true, text: "Eau restante ≈ 24 % · pesée" });
    expect(gaugeView({ level: 0.5, source: "estimé" }).low).toBe(false);
    expect(eventLine({ type: "water", feedback: "dry", ml: 330 })).toBe("Trop sec, arrosée (330 ml)");
    expect(eventLine({ type: "check_wet" })).toBe("Encore humide, pas arrosée");
    expect(eventLine({ type: "weigh", poids: 3040 })).toBe("Pesée : 3040 g");
    expect(eventLine({ type: "note", texte: "Ajoutée à la collection" })).toBe("Ajoutée à la collection");
    expect(checkToast("wet", {}, { interval: 9 })).toBe("Rien à faire. Revérif dans 2 j, intervalle appris : 9 j");
    expect(checkToast("dry", {}, { interval: 6 })).toBe("Arrosée. Vérif plus tôt la prochaine fois : 6 j");
  });

  it("escapes text, draws the plant by its species, and makes event ids the server accepts", () => {
    expect(esc(`<b a="x">'&'</b>`)).toBe("&lt;b a=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/b&gt;");
    expect(kind("Sansevieria Dracaena trifasciata")).toBe("san");
    expect(kind("Pothos")).toBe("pot");
    expect(kind("Fougère")).toBe("gen");
    expect(plantSvg(plant())).toMatch(/^<svg viewBox="0 0 100 100"/);
    expect(eventId()).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  });
});

describe("the card's repotting advice (SPEC §3.8)", () => {
  it("titles it, keeps its reasons, and says the pot and when; nothing without advice", () => {
    expect(repotView(null)).toBeNull();
    const why = ["Elle mesure 95 cm pour un pot de 24 cm : ses racines manquent sans doute de place."];
    expect(repotView({ level: "rempoter", why, pot: { min: 28, max: 30 }, when: "au printemps, quand elle repart" })).toEqual({
      title: "À rempoter", lines: why,
      advice: "Donne-lui un pot de 28 à 30 cm (pas plus grand d’un coup : trop de terre reste humide), au printemps, quand elle repart.",
    });
    expect(repotView({ level: "verifier", why: ["x"], pot: { min: 16, max: 18 }, when: "maintenant" })).toMatchObject({ title: "Peut-être à l’étroit", advice: "Si c’est le cas : un pot de 16 à 18 cm, maintenant." });
    expect(repotView({ level: "bouture", why: ["y"], pot: { min: 8, max: 10 }, when: "quand les racines sont là" })).toEqual({ title: "Bouture", lines: ["y"], advice: "" });
  });
});

describe("the passkey helpers", () => {
  it("convert base64url both ways and name the device", () => {
    const buf = b64urlToBuf("AQID");
    expect([...new Uint8Array(buf)]).toEqual([1, 2, 3]);
    expect(bufToB64url(buf)).toBe("AQID");
    expect(creationOptions({ challenge: "AQID", user: { id: "AQID" } }).user.id).toBeInstanceOf(ArrayBuffer);
    expect(deviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)")).toBe("iPhone / iPad");
    expect(deviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("PC Windows");
  });
});

/** The page's client over the real app (the local mode), with the network switchable and a memory storage. */
function client() {
  const app = localApp(memoryDb());
  const net = { up: true, readOnly: false };
  const fetchFn = async (url: string, init: RequestInit) => {
    if (!net.up) throw new TypeError("network down");
    // as the artifact face's fixture answers every write (hub-apps ADR-059)
    if (net.readOnly && init.method !== "GET") return Response.json({ error: "Refusé : lecture seule", readOnly: true }, { status: 403 });
    return app.request(url, init);
  };
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) };
  let n = 0;
  const api = createApi({ care, today: (tz: string) => todayIn(tz, new Date()), fetch: fetchFn, storage, newId: () => `evt-test-${String(++n).padStart(4, "0")}` });
  return { api, net, store };
}

describe("the page's client and its offline queue", () => {
  it("loads the plants, the settings and the local user", async () => {
    const { api } = client();
    const v = await api.load();
    expect(v.offline).toBe(false);
    expect(v.me).toMatchObject({ mode: "local" });
    expect(v.settings.timeZone).toBe("Europe/Paris");
    expect(v.plants).toEqual([]);
  });

  it("records a check online: sent at once, the server's plant kept", async () => {
    const { api } = client();
    await api.load();
    const made = await api.addPlant({ nom: "Fougère", lumiere: "moyenne", pot: { d: 14, mat: "plastique", drain: true } });
    await api.load();
    const r = await api.record({ plantId: made.id, type: "water", feedback: "dry" });
    expect(r.sent).toBe(true);
    expect(r.before.interval).toBe(7);
    expect(r.after.interval).toBe(6);
    expect(api.current()!.pending).toBe(0);
    expect((await api.load()).plants[0]).toMatchObject({ interval: 6, due: false });
  });

  it("still loads the plants when the queue is refused whole (a read-only copy's 403): the queue stays pending", async () => {
    const { api, net } = client();
    await api.load();
    const made = await api.addPlant({ nom: "Fougère", lumiere: "moyenne", pot: { d: 14, mat: "plastique", drain: true } });
    await api.load();
    net.readOnly = true;
    await expect(api.record({ plantId: made.id, type: "water", feedback: "dry" })).rejects.toMatchObject({ status: 403 });
    const v = await api.load();
    expect(v.offline).toBe(false);
    expect(v.pending).toBe(1);
    expect(v.plants[0]).toMatchObject({ id: made.id, interval: 6 });
    net.readOnly = false;
    expect((await api.load()).pending).toBe(0);
  });

  it("applies the season offline as the server does (SPEC §3.6)", async () => {
    const { api, net } = client();
    const v = await api.load();
    expect(v.settings).toMatchObject({ seasons: "auto", saison: { hemisphere: "nord" } });
    const made = await api.addPlant({ nom: "Fougère", lumiere: "moyenne", pot: { d: 14, mat: "plastique", drain: true } });
    await api.load();
    net.up = false;
    const r = await api.record({ plantId: made.id, type: "water", feedback: "ok" });
    expect(r.after.intervalSaison).toBe(care.seasonalInterval(7, r.event.date, "nord"));
    net.up = true;
    const server = (await api.load()).plants[0];
    expect(server).toMatchObject({ nextCheck: r.after.nextCheck, intervalSaison: r.after.intervalSaison });
  });

  it("says a sensor's reading, and keeps its water level on the offline copy (SPEC §3.7)", async () => {
    expect(readingLine({ humidite: 34, lux: 1200, temp: 21.5, ec: 350, batterie: 87, date: "2026-12-07", capteur: "Flower care" }))
      .toMatch(/^34 % d’humidité, 1.200 lux, 21,5 °C, 350 µS\/cm, pile 87 % \(lun\.? 7 déc\.?, Flower care\)$/);
    expect(readingLine({ humidite: 20, lux: null, temp: null, ec: null, batterie: null, date: "2026-12-07", capteur: "" })).toMatch(/^20 % d’humidité \(lun/);
    expect(readingLine(null)).toBe("");
    const { api, net } = client();
    await api.load();
    const made = await api.addPlant({ nom: "Fougère", lumiere: "moyenne", pot: { d: 14, mat: "plastique", drain: true } });
    await api.addReading(made.id, { humidite: 60 });
    await api.load();
    net.up = false;
    const offline = await api.load();
    expect(offline.plants[0].eau).toEqual({ level: 1, source: "capteur" });
  });

  it("lays out the add screen's identification, its failures and what it adds to the plant (SPEC §6)", () => {
    const res = { candidats: [{ espece: "Monstera", latin: "Monstera deliciosa", confiance: 0.92 }, { espece: "Philodendron", latin: "P. x", confiance: 0.2 }], arrosageJours: 8, lumiere: "moyenne", toxique: true, conseil: "Arrose peu." };
    expect(identifyHtml({ url: null, res: null, pick: 0, busy: false, msg: "" }, null)).toContain("Prendre ou choisir une photo");
    const on = identifyHtml({ url: "blob:x", res, pick: 1, busy: false, msg: "" }, { enabled: true });
    expect(on).toContain('data-a="ident"');
    expect(on).toContain("Relancer l’identification");
    expect(on).toContain('<button class="on" data-a="pick" data-i="1">Philodendron <small>20 %</small></button>');
    const off = identifyHtml({ url: "blob:x", res: null, pick: 0, busy: false, msg: "" }, { enabled: false });
    expect(off).not.toContain('data-a="ident"');
    expect(off).toContain("pas activée sur ce serveur");
    expect(identifyFailure({ status: 429 })).toMatch(/limite du jour/);
    expect(identifyFailure({ status: 0 })).toMatch(/Hors ligne/);
    expect(identifyFailure({ status: 502 })).toBe("Identification impossible : renseigne l’espèce à la main.");
    expect(newPlantFromIdentification(res, 0, "Monstera")).toEqual({ arrosageJours: 8, toxique: true, conseil: "Arrose peu.", latin: "Monstera deliciosa" });
    expect(newPlantFromIdentification(res, 0, "Mon monstera")).toEqual({ arrosageJours: 8, toxique: true, conseil: "Arrose peu." });
    expect(newPlantFromIdentification(null, 0, "x")).toEqual({});
  });

  it("lays out the chat and sends its last 20 turns, a question first (SPEC §6.2)", () => {
    const turns = Array.from({ length: 23 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `t${i}` }));
    const w = chatWindow(turns);
    expect(w).toHaveLength(19);
    expect(w[0]).toEqual({ role: "user", content: "t4" });
    expect(w[18]).toEqual({ role: "user", content: "t22" });
    expect(chatWindow([{ role: "user", content: "a" }])).toHaveLength(1);
    expect(chatHtml([], false)).toContain("Pose une question");
    const html = chatHtml([{ role: "user", content: "<b>?</b>" }, { role: "assistant", content: "Oui." }], true);
    expect(html).toContain('<li class="q"><b>Toi</b><span>&lt;b&gt;?&lt;/b&gt;</span></li>');
    expect(html).toContain('<li class="a"><b>Claude</b><span>Oui.</span></li>');
    expect(html).toContain('<span class="meta">…</span>');
  });

  it("lays out a photo's diagnosis and says why a Claude feature failed (SPEC §6.1)", () => {
    const html = diagnosisHtml({ etat: "malade", problemes: [{ nom: "Cochenilles", confiance: 0.8, signes: "amas <blancs>" }], aFaire: ["Isoler la plante"], resume: "Cochenilles probables." });
    expect(html).toContain('class="scan diag bad"');
    expect(html).toContain("<b>Malade</b> : Cochenilles probables.");
    expect(html).toContain("<b>Cochenilles</b><span>80 % · amas &lt;blancs&gt;</span>");
    expect(html).toContain("<li>Isoler la plante</li>");
    expect(diagnosisHtml({ etat: "saine", problemes: [], aFaire: [], resume: "" })).toContain('class="scan diag ok"');
    expect(aiFailure({ status: 429 }, "Le diagnostic")).toBe("Le diagnostic n’est plus disponible aujourd’hui (limite du jour atteinte).");
    expect(aiFailure({ status: 503 }, "Le chat")).toBe("Le chat n’est pas activé sur ce serveur (pas de clé Claude).");
    expect(aiFailure({ status: 0 }, "Le diagnostic")).toBe("Hors ligne : le diagnostic demande le réseau.");
  });

  it("reads an invitation's link and lays out the shared household (SPEC §5.11)", () => {
    const t = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQ";
    expect(invitationToken(`/i/${t}`)).toBe(t);
    expect(invitationToken("/i/short")).toBeNull();
    expect(invitationToken("/p/plant-1")).toBeNull();
    const members = [
      { userId: "u1", displayName: "Alice", role: "owner", joinedAt: "2026-12-01" },
      { userId: "u2", displayName: "Bob", role: "member", joinedAt: "2026-12-07" },
    ];
    const owner = householdHtml({ invites: true, role: "owner", members, invitations: [{ id: "i1", role: "member", expiresAt: "2026-12-14T10:00:00.000Z" }] }, "u1", "https://plantes.example/i/" + t);
    expect(owner).toContain("Alice (toi)");
    expect(owner).toContain('data-a="hhRole" data-u="u2" data-r="owner"');
    expect(owner).toContain('data-a="hhInvite"');
    expect(owner).toContain('data-a="hhRevoke" data-i="i1"');
    expect(owner).toContain(`value="https://plantes.example/i/${t}"`);
    expect(owner).not.toContain("Quitter le foyer");
    const member = householdHtml({ invites: true, role: "member", members, invitations: [] }, "u2");
    expect(member).toContain("Quitter le foyer");
    expect(member).not.toContain("hhInvite");
    expect(member).not.toContain("hhRole");
    expect(householdHtml({ invites: false, role: "owner", members: [members[0]] }, "u1")).toContain("mode local");
    expect(joinHtml({ householdName: "Maison de <Alice>", invitedBy: "Alice", role: "member" })).toContain("Rejoindre « Maison de &lt;Alice&gt; »");
  });

  it("lays out the stock by category and writes the shopping list (SPEC §5.10)", () => {
    const soil = { nom: "Terreau", categorie: "terreau", quantite: 4.5, unite: "L", seuil: 5 };
    const pots = { nom: "Pots 14 cm", categorie: "pot", quantite: 0, unite: "", seuil: 1 };
    const food = { nom: "Engrais", categorie: "engrais", quantite: 1, unite: "L", seuil: 0.25 };
    expect(stockGroups([pots, soil, food]).map((g: { label: string }) => g.label)).toEqual(["Terreau", "Engrais", "Pots"]);
    expect(stockLine(soil)).toBe("reste 4,5 L · à racheter à 5 L ou moins");
    expect(coursesText([soil, pots])).toBe("Courses pour les plantes :\n- Terreau (reste 4,5 L)\n- Pots 14 cm (reste 0)");
    expect(coursesText([])).toBe("");
  });

  it("says what the season does, on the account and the card", () => {
    expect(seasonLine({ hemisphere: "nord", season: "hiver", factor: 1.25 })).toBe("Hiver (hémisphère nord) : les intervalles appris sont allongés (× 1,25).");
    expect(seasonLine({ hemisphere: "sud", season: "été", factor: 0.85 })).toBe("Été (hémisphère sud) : les intervalles appris sont raccourcis (× 0,85).");
    expect(seasonLine({ hemisphere: "nord", season: "printemps", factor: 1 })).toBe("Printemps (hémisphère nord) : les intervalles appris s’appliquent tels quels.");
    expect(seasonLine({ hemisphere: "off", season: null, factor: 1 })).toBe("Sans saisons : la vérification suit l’intervalle appris.");
    expect(intervalNote({ interval: 7, intervalSaison: 9 }, { hemisphere: "nord", season: "hiver", factor: 1.25 })).toBe(" (7 j appris, × 1,25 en hiver)");
    expect(intervalNote({ interval: 7, intervalSaison: 7 }, { hemisphere: "nord", season: "printemps", factor: 1 })).toBe("");
    expect(checkToast("ok", {}, { interval: 7, intervalSaison: 9 })).toBe("Arrosée. Prochaine vérif dans 9 j");
  });

  it("records the round offline by the same rules, opens on the copy, then sends the queue once", async () => {
    const { api, net } = client();
    await api.load();
    const made = await api.addPlant({ nom: "Fougère", lumiere: "moyenne", pot: { d: 14, mat: "plastique", drain: true } });
    await api.load();
    net.up = false;
    const r = await api.record({ plantId: made.id, type: "check_wet" });
    expect(r.sent).toBe(false);
    expect(r.after).toMatchObject({ interval: 9, due: false });
    const offline = await api.load();
    expect(offline).toMatchObject({ offline: true, pending: 1 });
    expect(offline.plants[0].interval).toBe(9);
    net.up = true;
    const back = await api.load();
    expect(back).toMatchObject({ offline: false, pending: 0 });
    expect(back.plants[0]).toMatchObject({ interval: 9 });
    expect(await api.flush()).toEqual([]);
    const history = await api.events(made.id);
    expect(history.filter((e: { type: string }) => e.type === "check_wet")).toHaveLength(1);
  });

  it("shows a weighing's water at once, from the pot's calibration", async () => {
    const { api, net } = client();
    await api.load();
    const made = await api.addPlant({ nom: "Fougère", lumiere: "moyenne", pot: { d: 14, mat: "plastique", drain: true } });
    await api.patchPlant(made.id, { poidsSec: 1000, poidsPlein: 1400 });
    await api.load();
    net.up = false;
    const r = await api.record({ plantId: made.id, type: "weigh", poids: 1100 });
    expect(r.after.eau).toEqual({ level: 0.25, source: "pesée" });
  });

  it("refuses the other writes offline, and throws a sign-in refusal", async () => {
    const { api, net } = client();
    await api.load();
    net.up = false;
    await expect(api.addPlant({ nom: "x" })).rejects.toMatchObject({ status: 0 });
    net.up = true;
    await expect(api.addPlant({ nom: "x", pot: { d: 3 } })).rejects.toBeInstanceOf(ApiError);
  });

  it("forgets the copy and the queue on sign-out", async () => {
    const { api, store } = client();
    await api.load();
    expect(store.has("plantes:snapshot")).toBe(true);
    api.forget();
    expect(store.size).toBe(0);
    expect(api.current()).toBeNull();
  });
});
