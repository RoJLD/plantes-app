// The shared household's routes (SPEC §5.11): its members and roles, the invitations an owner makes, and accepting
// one. Mounted by createApp (./app.ts), after its sign-in middleware. Invitations need accounts: the local mode (one
// user on the PC, no sign-in) refuses them.
import type { Context, Hono } from "hono";
import { HouseholdRefusal, type Role } from "../store/household.ts";
import type { Store } from "../store/store.ts";
import type { AppEnv } from "./app.ts";
import { asObject, InputError } from "./input.ts";

const TOKEN = /^[A-Za-z0-9_-]{20,100}$/;
const ROLES: readonly Role[] = ["owner", "member"];

async function body(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    throw new InputError("body", "the body must be JSON");
  }
}

function role(v: unknown, fallback?: Role): Role {
  if (v === undefined && fallback) return fallback;
  if (typeof v === "string" && (ROLES as readonly string[]).includes(v)) return v as Role;
  throw new InputError("role", "role must be owner or member");
}

function token(c: Context): string {
  const t = c.req.param("token") ?? "";
  if (!TOKEN.test(t)) throw new HouseholdRefusal(404, "no such invitation");
  return t;
}

/** The link an invitation opens: `<origin>/i/<token>` (the origin a phone reaches, as a pot label's). */
export const invitationUrl = (origin: string, t: string): string => `${origin.replace(/\/+$/, "")}/i/${encodeURIComponent(t)}`;

export function mountHousehold(app: Hono<AppEnv>, store: Store, { origin, invites }: { origin?: string; invites: boolean }): void {
  const hh = store.household;
  const ctx = (c: Context<AppEnv>) => ({ h: c.get("household"), userId: c.get("userId") });
  const noInvites = () => {
    if (!invites) throw new HouseholdRefusal(403, "a shared household needs accounts (passkeys): the local mode has one user");
  };

  app.get("/api/household", async (c) => {
    const { h } = ctx(c);
    return c.json({
      id: h.id,
      name: h.name,
      role: h.role,
      invites,
      members: await hh.members(h.id),
      invitations: h.role === "owner" ? await hh.invitations(h.id) : [],
    });
  });

  app.post("/api/household/invitations", async (c) => {
    noInvites();
    const { h, userId } = ctx(c);
    const b = c.req.header("content-type")?.includes("json") ? asObject(await body(c)) : {};
    const { token: t, invitation } = await hh.invite(h.id, userId, role(b.role, "member"));
    return c.json({ ...invitation, url: invitationUrl(origin ?? new URL(c.req.url).origin, t) }, 201);
  });

  app.delete("/api/household/invitations/:id", async (c) => {
    const { h, userId } = ctx(c);
    return (await hh.revoke(h.id, userId, c.req.param("id"))) ? c.body(null, 204) : c.json({ error: "no such invitation" }, 404);
  });

  app.patch("/api/household/members/:userId", async (c) => {
    const { h, userId } = ctx(c);
    return c.json(await hh.setRole(h.id, userId, c.req.param("userId"), role(asObject(await body(c)).role)));
  });

  app.delete("/api/household/members/:userId", async (c) => {
    const { h, userId } = ctx(c);
    return c.json(await hh.remove(h.id, userId, c.req.param("userId")));
  });

  app.get("/api/invitations/:token", async (c) => {
    noInvites();
    return c.json(await hh.preview(token(c)));
  });

  app.post("/api/invitations/:token/accept", async (c) => {
    noInvites();
    const householdId = await hh.accept(token(c), c.get("userId"));
    return c.json({ householdId });
  });
}
