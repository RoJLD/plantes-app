// The soil sensors' routes (SPEC §3.7): the page posts what it read from a plant's Bluetooth sensor, taken on the
// household's today, and lists a plant's readings. Mounted by createApp (./app.ts), after its sign-in middleware.
import type { Context, Hono } from "hono";
import type { Store } from "../store/store.ts";
import type { AppEnv } from "./app.ts";
import { InputError, parseNewReading } from "./input.ts";

export function mountReadings(app: Hono<AppEnv>, store: Store): void {
  app.post("/api/plants/:id/readings", async (c: Context<AppEnv>) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      throw new InputError("body", "the body must be JSON");
    }
    const h = c.get("household");
    const r = await store.readings.add(h.id, c.get("userId"), c.req.param("id")!, store.today(h), parseNewReading(body));
    if (!r) return c.json({ error: "no such plant" }, 404);
    return c.json({ reading: r, plant: await store.getPlant(h, r.plantId) }, 201);
  });

  app.get("/api/plants/:id/readings", async (c: Context<AppEnv>) => {
    const list = await store.readings.list(c.get("household").id, c.req.param("id")!);
    return list ? c.json(list) : c.json({ error: "no such plant" }, 404);
  });
}
