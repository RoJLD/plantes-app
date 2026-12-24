// The health record's routes (SPEC §5.12): the catalogue of ailments, each plant's episodes, their follow-up and
// re-checks, and the household's episodes in progress. Mounted by createApp (./app.ts), after its sign-in middleware.
// Works without Claude: the diagnosis by photo only proposes an episode (its problems point into the catalogue).
import type { Context, Hono } from "hono";
import { addDays, isDay } from "../core/days.js";
import { AILMENTS, ailmentOf, firstRecheck, KIND_LABEL, RECHECK_MAX, STATUSES, SYMPTOMS } from "../core/health.js";
import { episodeName, type EpisodePatch, type EpisodeSource, type NewEpisode } from "../store/health.ts";
import type { Store } from "../store/store.ts";
import type { AppEnv } from "./app.ts";
import { asObject, InputError, oneOf, text } from "./input.ts";

const SOURCES: readonly EpisodeSource[] = ["manuel", "diagnostic"];

async function body(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new InputError("body", "the body must be JSON");
  }
}

/** A re-check day: today to 60 days ahead, or null (none planned). */
function recheck(v: unknown, today: string): string | null {
  if (v === null) return null;
  if (!isDay(v) || v < today || v > addDays(today, RECHECK_MAX)) {
    throw new InputError("revoir", `revoir must be a day from today to ${RECHECK_MAX} days ahead, or null`);
  }
  return v;
}

/** A new episode: an ailment of the catalogue (`mal`) or a name, its first day (today by default, 365 days back at most), its re-check. */
export function parseNewEpisode(raw: unknown, today: string): NewEpisode {
  const b = asObject(raw);
  let mal: string | null = null;
  if (b.mal !== undefined && b.mal !== null) {
    if (typeof b.mal !== "string" || !ailmentOf(b.mal)) throw new InputError("mal", "mal must be an ailment of the catalogue (GET /api/maux), or null");
    mal = b.mal;
  }
  const nom = episodeName(mal, text(b.nom, "nom", 80));
  if (!nom) throw new InputError("nom", "nom is required when mal is not given");
  let debut = today;
  if (b.debut !== undefined) {
    if (!isDay(b.debut) || b.debut > today || b.debut < addDays(today, -365)) throw new InputError("debut", "debut must be a day of the last year, today at the latest");
    debut = b.debut;
  }
  return {
    mal,
    nom,
    debut,
    revoir: b.revoir === undefined ? firstRecheck(mal, today) : recheck(b.revoir, today),
    note: text(b.note, "note", 400) ?? "",
    source: b.source === undefined ? "manuel" : oneOf(b.source, "source", SOURCES),
    photoId: b.photoId === undefined || b.photoId === null ? null : text(b.photoId, "photoId", 80, { required: true })!,
  };
}

/** An episode's change: a follow-up note, the next re-check (null: none), healed or in progress again, its name. */
export function parseEpisodePatch(raw: unknown, today: string): EpisodePatch {
  const b = asObject(raw);
  const p: EpisodePatch = {};
  if (b.nom !== undefined) p.nom = text(b.nom, "nom", 80, { required: true });
  if (b.note !== undefined) p.note = text(b.note, "note", 400) ?? "";
  if (b.revoir !== undefined) p.revoir = recheck(b.revoir, today);
  if (b.statut !== undefined) p.statut = oneOf(b.statut, "statut", STATUSES);
  if (!Object.keys(p).length) throw new InputError("body", "nothing to change");
  return p;
}

export function mountHealth(app: Hono<AppEnv>, store: Store): void {
  const today = (c: Context<AppEnv>) => store.today(c.get("household"));
  const hid = (c: Context<AppEnv>) => c.get("household").id;

  // the catalogue, as the page also reads it from the shared core
  app.get("/api/maux", (c) => c.json({ maux: AILMENTS, symptomes: SYMPTOMS, genres: KIND_LABEL }));

  app.get("/api/episodes", async (c) => c.json({ episodes: await store.health.open(hid(c)) }));

  app.get("/api/plants/:id/episodes", async (c) => {
    const episodes = await store.health.list(hid(c), c.req.param("id"));
    return episodes ? c.json({ episodes }) : c.json({ error: "no such plant" }, 404);
  });

  app.post("/api/plants/:id/episodes", async (c) => {
    const day = today(c);
    const episode = await store.health.add(hid(c), c.get("userId"), c.req.param("id"), day, parseNewEpisode(await body(c), day));
    if (!episode) return c.json({ error: "no such plant" }, 404);
    return c.json({ episode, plant: await store.getPlant(c.get("household"), episode.plantId) }, 201);
  });

  app.patch("/api/episodes/:id", async (c) => {
    const day = today(c);
    const episode = await store.health.update(hid(c), c.get("userId"), c.req.param("id"), day, parseEpisodePatch(await body(c), day));
    if (!episode) return c.json({ error: "no such episode" }, 404);
    return c.json({ episode, plant: await store.getPlant(c.get("household"), episode.plantId) });
  });

  app.delete("/api/episodes/:id", async (c) =>
    (await store.health.remove(hid(c), c.req.param("id"))) ? c.body(null, 204) : c.json({ error: "no such episode" }, 404),
  );
}
