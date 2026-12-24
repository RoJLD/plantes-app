// Plantes' shared household (SPEC §5.11): its members and their roles, the invitations an owner makes, and what
// joining does. A user belongs to one household; whoever accepts an invitation brings their own plants, with their
// history, photos and stock (the owner, 2026-12-07), when they were their household's only member.
import { randomToken, sha256 } from "../auth/accounts.ts";
import type { SqlDb, Statement } from "@hub/web-kit/store";

export type Role = "owner" | "member";

/** How long an invitation link stays valid. */
export const INVITATION_DAYS = 7;

export interface Member {
  userId: string;
  displayName: string;
  role: Role;
  joinedAt: string;
}

export interface Invitation {
  id: string;
  role: Role;
  createdBy: string | null;
  createdAt: string;
  expiresAt: string;
}

/** What the invitee sees before accepting. */
export interface InvitationPreview {
  householdName: string;
  invitedBy: string | null;
  role: Role;
  expiresAt: string;
}

/** A refusal the API turns into its status: 403 not allowed, 404 unknown, 409 conflict, 410 used or expired. */
export class HouseholdRefusal extends Error {
  constructor(
    public readonly status: 403 | 404 | 409 | 410,
    message: string,
  ) {
    super(message);
  }
}

interface InvitationRow {
  id: string;
  household_id: string;
  created_by: string | null;
  role: Role;
  created_at: string;
  expires_at: string;
  used_at: string | null;
}

export class HouseholdStore {
  constructor(
    private readonly db: SqlDb,
    private readonly now: () => Date,
    private readonly newId: () => string,
    /** Removes images whose rows are gone (the Store's). */
    private readonly dropBlobs: (keys: string[]) => Promise<void>,
  ) {}

  private iso(): string {
    return this.now().toISOString();
  }

  /** The household's members, the owners first, then by arrival. */
  async members(householdId: string): Promise<Member[]> {
    return this.db.all<Member>(
      `SELECT m.user_id AS userId, u.display_name AS displayName, m.role, m.created_at AS joinedAt FROM members m JOIN users u ON u.id = m.user_id
       WHERE m.household_id = ? ORDER BY m.role = 'owner' DESC, m.created_at, m.user_id`,
      [householdId],
    );
  }

  private async roleOf(householdId: string, userId: string): Promise<Role | null> {
    return (await this.db.first<{ role: Role }>("SELECT role FROM members WHERE household_id = ? AND user_id = ?", [householdId, userId]))?.role ?? null;
  }

  private async owners(householdId: string): Promise<number> {
    return (await this.db.first<{ n: number }>("SELECT COUNT(*) AS n FROM members WHERE household_id = ? AND role = 'owner'", [householdId]))!.n;
  }

  private async requireOwner(householdId: string, userId: string): Promise<void> {
    if ((await this.roleOf(householdId, userId)) !== "owner") throw new HouseholdRefusal(403, "only an owner of the household may do this");
  }

  // --- invitations ---

  /** A new invitation (an owner's): its token, shown once, and its row. */
  async invite(householdId: string, userId: string, role: Role = "member"): Promise<{ token: string; invitation: Invitation }> {
    await this.requireOwner(householdId, userId);
    const token = randomToken();
    const id = this.newId();
    const at = this.now();
    const expires = new Date(at.getTime() + INVITATION_DAYS * 864e5).toISOString();
    await this.db.run(
      "INSERT INTO invitations (id, token_hash, household_id, created_by, role, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [id, await sha256(token), householdId, userId, role, at.toISOString(), expires],
    );
    return { token, invitation: { id, role, createdBy: userId, createdAt: at.toISOString(), expiresAt: expires } };
  }

  /** The household's pending invitations (neither used nor expired), the newest first. */
  async invitations(householdId: string): Promise<Invitation[]> {
    return this.db.all<Invitation>(
      `SELECT id, role, created_by AS createdBy, created_at AS createdAt, expires_at AS expiresAt FROM invitations
       WHERE household_id = ? AND used_at IS NULL AND expires_at > ? ORDER BY created_at DESC, id`,
      [householdId, this.iso()],
    );
  }

  /** Withdraws a pending invitation (an owner's); false when it is not the household's. */
  async revoke(householdId: string, userId: string, id: string): Promise<boolean> {
    await this.requireOwner(householdId, userId);
    return (await this.db.run("DELETE FROM invitations WHERE id = ? AND household_id = ? AND used_at IS NULL", [id, householdId])).changes > 0;
  }

  private async valid(token: string): Promise<InvitationRow> {
    const r = await this.db.first<InvitationRow>("SELECT * FROM invitations WHERE token_hash = ?", [await sha256(token)]);
    if (!r) throw new HouseholdRefusal(404, "no such invitation");
    if (r.used_at) throw new HouseholdRefusal(410, "this invitation was already used");
    if (r.expires_at <= this.iso()) throw new HouseholdRefusal(410, "this invitation has expired");
    return r;
  }

  /** What an invitation offers, for the invitee to accept or not. */
  async preview(token: string): Promise<InvitationPreview> {
    const r = await this.valid(token);
    const h = await this.db.first<{ name: string }>("SELECT name FROM households WHERE id = ?", [r.household_id]);
    const by = r.created_by ? await this.db.first<{ display_name: string }>("SELECT display_name FROM users WHERE id = ?", [r.created_by]) : null;
    return { householdName: h?.name ?? "", invitedBy: by?.display_name ?? null, role: r.role, expiresAt: r.expires_at };
  }

  /**
   * Accepts an invitation: the user joins its household with its role and their reminder hour. When they were their
   * own household's only member, its plants (the examples left aside), events, photos and stock come along and the old
   * household goes; otherwise they leave it to its other members. One batch; the invitation is used once.
   */
  async accept(token: string, userId: string): Promise<string> {
    const inv = await this.valid(token);
    const old = await this.db.first<{ household_id: string; reminder_time: string }>(
      "SELECT household_id, reminder_time FROM members WHERE user_id = ? ORDER BY created_at, household_id LIMIT 1",
      [userId],
    );
    if (old?.household_id === inv.household_id) throw new HouseholdRefusal(409, "you are already a member of this household");
    const at = this.iso();
    const to = inv.household_id;
    const statements: Statement[] = [];
    let keys: string[] = [];
    if (old) {
      const alone = (await this.db.first<{ n: number }>("SELECT COUNT(*) AS n FROM members WHERE household_id = ?", [old.household_id]))!.n === 1;
      if (alone) {
        const from = old.household_id;
        // the examples stay behind and go with the old household; the user's own plants come along
        keys = (await this.db.all<{ blob_key: string }>(
          "SELECT ph.blob_key FROM photos ph JOIN plants p ON p.id = ph.plant_id WHERE ph.household_id = ? AND p.sample = 1",
          [from],
        )).map((r) => r.blob_key);
        statements.push(
          { sql: "DELETE FROM plants WHERE household_id = ? AND sample = 1", params: [from] },
          { sql: "UPDATE plants SET household_id = ? WHERE household_id = ?", params: [to, from] },
          { sql: "UPDATE events SET household_id = ? WHERE household_id = ?", params: [to, from] },
          { sql: "UPDATE photos SET household_id = ? WHERE household_id = ?", params: [to, from] },
          { sql: "UPDATE stock SET household_id = ? WHERE household_id = ?", params: [to, from] },
          { sql: "UPDATE readings SET household_id = ? WHERE household_id = ?", params: [to, from] },
          { sql: "DELETE FROM households WHERE id = ?", params: [from] },
        );
      } else {
        statements.push({ sql: "DELETE FROM members WHERE household_id = ? AND user_id = ?", params: [old.household_id, userId] });
      }
    }
    statements.push(
      {
        sql: "INSERT INTO members (household_id, user_id, role, reminder_time, created_at) VALUES (?, ?, ?, ?, ?)",
        params: [to, userId, inv.role, old?.reminder_time ?? "08:00", at],
      },
      // used once: a second accept of the same token changes nothing (its WHERE no longer matches)
      { sql: "UPDATE invitations SET used_at = ?, used_by = ? WHERE id = ? AND used_at IS NULL", params: [at, userId, inv.id] },
    );
    await this.db.batch(statements);
    await this.dropBlobs(keys);
    return to;
  }

  // --- members ---

  /** An owner changes a member's role; the last owner cannot step down. */
  async setRole(householdId: string, userId: string, target: string, role: Role): Promise<Member[]> {
    await this.requireOwner(householdId, userId);
    const current = await this.roleOf(householdId, target);
    if (!current) throw new HouseholdRefusal(404, "no such member");
    if (current === "owner" && role === "member" && (await this.owners(householdId)) === 1) {
      throw new HouseholdRefusal(409, "the household needs an owner: make someone else owner first");
    }
    await this.db.run("UPDATE members SET role = ? WHERE household_id = ? AND user_id = ?", [role, householdId, target]);
    return this.members(householdId);
  }

  /**
   * A member leaves (themself), or an owner removes them. The last owner cannot leave while others remain, and nobody
   * leaves a household of one. The plants stay with the household; the one who left gets a new household at their
   * next visit.
   */
  async remove(householdId: string, userId: string, target: string): Promise<Member[]> {
    if (target !== userId) await this.requireOwner(householdId, userId);
    const role = await this.roleOf(householdId, target);
    if (!role) throw new HouseholdRefusal(404, "no such member");
    const members = await this.members(householdId);
    if (members.length === 1) throw new HouseholdRefusal(409, "you are the household's only member");
    if (role === "owner" && (await this.owners(householdId)) === 1) {
      throw new HouseholdRefusal(409, "the household needs an owner: make someone else owner first");
    }
    await this.db.run("DELETE FROM members WHERE household_id = ? AND user_id = ?", [householdId, target]);
    return this.members(householdId);
  }

  /**
   * Before a user is erased: in each household they share where they are the last owner, the member who arrived
   * first becomes its owner, so a shared household never goes without one.
   */
  async handOver(userId: string): Promise<Statement[]> {
    const rows = await this.db.all<{ household_id: string }>(
      `SELECT m.household_id FROM members m WHERE m.user_id = ? AND m.role = 'owner'
       AND NOT EXISTS (SELECT 1 FROM members o WHERE o.household_id = m.household_id AND o.role = 'owner' AND o.user_id <> ?)`,
      [userId, userId],
    );
    return rows.map((r) => ({
      sql: `UPDATE members SET role = 'owner' WHERE household_id = ? AND user_id = (SELECT user_id FROM members WHERE household_id = ? AND user_id <> ?
            ORDER BY created_at, user_id LIMIT 1)`,
      params: [r.household_id, r.household_id, userId],
    }));
  }
}
