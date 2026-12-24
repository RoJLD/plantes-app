import { describe, expect, it } from "vitest";
import type { Member } from "../src/store/household.ts";
import type { CareEvent, PlantView } from "../src/store/store.ts";
import { ALICE, BOB, FERN, localApp, memoryDb, NOW, testApp, TODAY } from "./helpers.ts";

// SPEC §5.11: an owner invites by a one-use link; whoever accepts brings their own plants (the owner, 2026-12-07); roles;
// who did the round.

const CAROL = "user-carol";

async function shared() {
  const t = await testApp({ samples: true });
  await t.store.ensureUser(CAROL, "Carol");
  const invite = async (by = ALICE, role?: string) =>
    (await t.json<{ id: string; url: string; role: string; expiresAt: string }>("POST", "/api/household/invitations", by, role ? { role } : {})).body;
  const tokenOf = (url: string) => url.split("/i/")[1]!;
  return { ...t, invite, tokenOf };
}

describe("an invitation", () => {
  it("is an owner's one-use link of 7 days, seen before it is accepted", async () => {
    const { json, invite, tokenOf } = await shared();
    const inv = await invite();
    expect(inv).toMatchObject({ role: "member", expiresAt: new Date(NOW.getTime() + 7 * 864e5).toISOString() });
    expect(inv.url).toMatch(/^http:\/\/localhost\/i\/[A-Za-z0-9_-]{43}$/);
    const preview = await json("GET", `/api/invitations/${tokenOf(inv.url)}`, BOB);
    expect(preview.body).toEqual({ householdName: "Maison de Alice", invitedBy: "Alice", role: "member", expiresAt: inv.expiresAt });
    expect((await json<{ invitations: unknown[] }>("GET", "/api/household", ALICE)).body.invitations).toHaveLength(1);
    expect((await json("POST", `/api/invitations/${tokenOf(inv.url)}/accept`, BOB)).status).toBe(200);
    expect((await json("POST", `/api/invitations/${tokenOf(inv.url)}/accept`, CAROL)).status).toBe(410);
    expect((await json("GET", `/api/invitations/${tokenOf(inv.url)}`, CAROL)).status).toBe(410);
    expect((await json("GET", "/api/invitations/not-a-token-at-all-xyz", CAROL)).status).toBe(404);
  });

  it("expires after 7 days, can be withdrawn, and is an owner's only", async () => {
    const { json, invite, tokenOf, clock } = await shared();
    const old = await invite();
    const gone = await invite();
    expect((await json("DELETE", `/api/household/invitations/${gone.id}`, ALICE)).status).toBe(204);
    expect((await json("GET", `/api/invitations/${tokenOf(gone.url)}`, BOB)).status).toBe(404);
    clock.now = new Date(NOW.getTime() + 7 * 864e5 + 1000);
    expect((await json("POST", `/api/invitations/${tokenOf(old.url)}/accept`, BOB)).status).toBe(410);
    clock.now = NOW;
    const again = await invite();
    await json("POST", `/api/invitations/${tokenOf(again.url)}/accept`, BOB);
    expect((await json("POST", "/api/household/invitations", BOB, {})).status).toBe(403);
    expect((await json("POST", `/api/invitations/${tokenOf((await invite()).url)}/accept`, BOB)).status).toBe(409);
  });

  it("is refused in the local mode, which has one user", async () => {
    const app = localApp(memoryDb());
    const res = await app.request("/api/household/invitations", { method: "POST" });
    expect(res.status).toBe(403);
    const h = (await (await app.request("/api/household")).json()) as { invites: boolean; members: Member[] };
    expect(h).toMatchObject({ invites: false, members: [{ displayName: "Moi", role: "owner" }] });
  });
});

describe("joining a household", () => {
  it("brings the joiner's own plants, history and stock, leaves the examples, and ends their old household", async () => {
    const { json, invite, tokenOf, store } = await shared();
    const bobs = (await json<PlantView>("POST", "/api/plants", BOB, { ...FERN, nom: "Fougère de Bob" })).body;
    await json("POST", "/api/events", BOB, { events: [{ id: "evt-bob-0001", plantId: bobs.id, date: TODAY, type: "water", feedback: "ok" }] });
    await json("POST", "/api/stock", BOB, { nom: "Terreau", quantite: 3, unite: "L" });
    const bobsOld = (await store.householdOf(BOB))!.id;
    await json("POST", `/api/invitations/${tokenOf((await invite()).url)}/accept`, BOB);
    const plants = (await json<PlantView[]>("GET", "/api/plants", ALICE)).body;
    expect(plants.filter((p) => !p.sample).map((p) => p.nom)).toEqual(["Fougère de Bob"]);
    expect(plants.filter((p) => p.sample)).toHaveLength(5); // Alice's examples; Bob's stayed behind and went
    expect((await json<CareEvent[]>("GET", `/api/plants/${bobs.id}/events`, ALICE)).body[0]).toMatchObject({ type: "water", userName: "Bob" });
    expect((await json<{ items: { nom: string }[] }>("GET", "/api/stock", ALICE)).body.items.map((i) => i.nom)).toEqual(["Terreau"]);
    expect((await store.householdOf(BOB))!.id).toBe((await store.householdOf(ALICE))!.id);
    expect(await store.listPlants({ id: bobsOld, name: "", timeZone: "Europe/Paris", role: "owner", reminderTime: "08:00", seasons: "auto" })).toEqual([]);
    const h = (await json<{ members: Member[] }>("GET", "/api/household", BOB)).body;
    expect(h.members.map((m) => [m.displayName, m.role])).toEqual([["Alice", "owner"], ["Bob", "member"]]);
  });

  it("says who did the round: the plant's last checker and each line of its history", async () => {
    const { json, invite, tokenOf } = await shared();
    await json("POST", `/api/invitations/${tokenOf((await invite()).url)}/accept`, BOB);
    const p = (await json<PlantView>("POST", "/api/plants", ALICE, FERN)).body;
    await json("POST", "/api/events", BOB, { events: [{ id: "evt-round-001", plantId: p.id, date: TODAY, type: "check_wet" }] });
    expect((await json<PlantView>("GET", `/api/plants/${p.id}`, ALICE)).body.lastCheckBy).toBe("Bob");
    await json("POST", "/api/events", ALICE, { events: [{ id: "evt-round-002", plantId: p.id, date: TODAY, type: "water", feedback: "dry" }] });
    expect((await json<PlantView>("GET", `/api/plants/${p.id}`, BOB)).body.lastCheckBy).toBe("Alice");
    const lines = (await json<CareEvent[]>("GET", `/api/plants/${p.id}/events`, BOB)).body;
    expect(lines.map((e) => [e.type, e.userName])).toEqual([["water", "Alice"], ["check_wet", "Bob"], ["note", "Alice"]]);
    expect((await json<{ members: number; role: string }>("GET", "/api/settings", BOB)).body).toMatchObject({ members: 2, role: "member" });
  });
});

describe("the members' roles", () => {
  it("let an owner promote, demote and remove, a member leave, and never leave the household without an owner", async () => {
    const { json, invite, tokenOf } = await shared();
    await json("POST", `/api/invitations/${tokenOf((await invite()).url)}/accept`, BOB);
    expect((await json("PATCH", "/api/settings", BOB, { householdName: "Chez Bob" })).status).toBe(403);
    expect((await json("PATCH", "/api/settings", BOB, { reminderTime: "19:00" })).status).toBe(200);
    expect((await json("PATCH", `/api/household/members/${ALICE}`, BOB, { role: "member" })).status).toBe(403);
    expect((await json("PATCH", `/api/household/members/${ALICE}`, ALICE, { role: "member" })).status).toBe(409);
    expect((await json("DELETE", `/api/household/members/${ALICE}`, ALICE)).status).toBe(409);
    const promoted = await json<Member[]>("PATCH", `/api/household/members/${BOB}`, ALICE, { role: "owner" });
    expect(promoted.body.map((m) => m.role)).toEqual(["owner", "owner"]);
    expect((await json<Member[]>("DELETE", `/api/household/members/${ALICE}`, ALICE)).body.map((m) => m.displayName)).toEqual(["Bob"]);
    // Alice, gone, gets a household of her own again at her next call
    expect((await json<{ members: Member[] }>("GET", "/api/household", ALICE)).body.members.map((m) => m.displayName)).toEqual(["Alice"]);
    expect((await json("DELETE", `/api/household/members/${BOB}`, BOB)).status).toBe(409); // alone
    expect((await json("PATCH", `/api/household/members/nobody`, BOB, { role: "owner" })).status).toBe(404);
    expect((await json("PATCH", `/api/household/members/${BOB}`, BOB, { role: "king" })).body).toMatchObject({ field: "role" });
  });

  it("hand a shared household to its first member when its last owner erases their account", async () => {
    const { json, invite, tokenOf, store } = await shared();
    await json("POST", `/api/invitations/${tokenOf((await invite()).url)}/accept`, BOB);
    const p = (await json<PlantView>("POST", "/api/plants", ALICE, FERN)).body;
    await store.deleteUser(ALICE);
    const h = (await store.householdOf(BOB))!;
    expect(h.role).toBe("owner");
    expect((await store.getPlant(h, p.id))?.nom).toBe("Fougère");
  });
});
