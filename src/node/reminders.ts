// One pass of the daily reminder (SPEC §5.6), for a host whose own scheduler runs it (cron, a cluster's job, Task
// Scheduler) with the server's timer off (PLANTES_REMINDERS=off). The same store, profile and keys as the server.
//
//   pnpm reminders                  # one pass: the members whose hour has come get « Tournée : N plantes »
import { resolve } from "node:path";
import { runReminders } from "../push/reminders.ts";
import { Store } from "../store/store.ts";
import { migrate, openSqlite, sqliteDb } from "@hub/web-kit/store/sqlite";
import { MIGRATIONS_DIR } from "../store/migrations.ts";
import { envWithProfile, readProfile } from "./profile.ts";
import { authFrom, labelOriginFrom, portFrom, vapidFromEnv } from "./server.ts";

export async function main(): Promise<number> {
  const env = envWithProfile(process.env, readProfile());
  const auth = authFrom(env, portFrom([], env));
  const vapid = vapidFromEnv(env, labelOriginFrom(env) ?? (auth.mode === "passkey" ? auth.origin : undefined));
  if (!vapid) {
    console.error("plantes reminders: no VAPID keys (PLANTES_VAPID_PUBLIC_KEY, PLANTES_VAPID_PRIVATE_KEY; pnpm vapid-keys)");
    return 2;
  }
  const dbPath = resolve(env.PLANTES_DB ?? "data/plantes.db");
  const sqlite = openSqlite(dbPath);
  migrate(sqlite, MIGRATIONS_DIR);
  // the reminder reads the plants and the subscriptions only: no photo is touched
  const store = new Store(sqliteDb(sqlite));
  const r = await runReminders({ store, vapid, log: console.error });
  console.log(`plantes reminders: ${r.members} member(s), ${r.sent} sent, ${r.dropped} forgotten, ${r.failed} failed`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  process.exitCode = await main();
}
