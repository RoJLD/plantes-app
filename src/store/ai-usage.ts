// The daily cap of the Claude features (SPEC §6): each user's calls per local day and feature, counted before a call.
import type { AiFeature } from "../claude/claude.ts";
import type { SqlDb } from "@hub/web-kit/store";

export class AiUsageStore {
  constructor(private readonly db: SqlDb) {}

  /**
   * Takes one call of `feature` for the user on `day` when fewer than `cap` were made: true, the count raised; false at
   * the cap, nothing changed. One statement, so two calls at once cannot both pass the last slot.
   */
  async take(userId: string, day: string, feature: AiFeature, cap: number): Promise<boolean> {
    if (cap <= 0) return false;
    const r = await this.db.run(
      `INSERT INTO ai_usage (user_id, day, feature, count) VALUES (?, ?, ?, 1)
       ON CONFLICT(user_id, day, feature) DO UPDATE SET count = count + 1 WHERE count < ?`,
      [userId, day, feature, cap],
    );
    return r.changes > 0;
  }

  /** How many calls of each feature the user made on `day`. */
  async used(userId: string, day: string): Promise<Record<AiFeature, number>> {
    const rows = await this.db.all<{ feature: AiFeature; count: number }>("SELECT feature, count FROM ai_usage WHERE user_id = ? AND day = ?", [userId, day]);
    const out: Record<AiFeature, number> = { identify: 0, diagnosis: 0, chat: 0 };
    for (const r of rows) out[r.feature] = r.count;
    return out;
  }
}
