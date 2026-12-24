// The stock's routes (SPEC §5.10): the household's potting soil, fertiliser, pots and the rest, and the shopping list
// of what is at or under its threshold. Mounted by createApp (./app.ts), after its sign-in middleware.
import type { Context, Hono } from "hono";
import type { Store } from "../store/store.ts";
import type { AppEnv } from "./app.ts";
import { InputError, parseNewStock, parseStockPatch } from "./input.ts";

async function body(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new InputError("body", "the body must be JSON");
  }
}

export function mountStock(app: Hono<AppEnv>, store: Store): void {
  const hid = (c: Context<AppEnv>) => c.get("household").id;

  app.get("/api/stock", async (c) => {
    const items = await store.stock.list(hid(c));
    return c.json({ items, courses: items.filter((i) => i.bas) });
  });

  app.post("/api/stock", async (c) => c.json(await store.stock.add(hid(c), parseNewStock(await body(c))), 201));

  app.patch("/api/stock/:id", async (c) => {
    const item = await store.stock.update(hid(c), c.req.param("id"), parseStockPatch(await body(c)));
    return item ? c.json(item) : c.json({ error: "no such stock item" }, 404);
  });

  app.delete("/api/stock/:id", async (c) =>
    (await store.stock.remove(hid(c), c.req.param("id"))) ? c.body(null, 204) : c.json({ error: "no such stock item" }, 404),
  );
}
