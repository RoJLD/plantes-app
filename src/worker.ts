// Plantes on Cloudflare Workers (the `cloudflare` profile, SPEC §5.1): the same app over D1 (binding DB), with
// passkey accounts at PLANTES_ORIGIN (the page's https origin), photos' images in R2 (binding PHOTOS; without it the
// photo routes answer 503), and the Claude features with the secret ANTHROPIC_API_KEY (off without it). The first
// install runs on the `network` profile; this entry stays ready for a Cloudflare host.
import { cspWith } from "@hub/web-kit/server";
import { workerEntry } from "@hub/web-kit/server/worker";
import type { D1Like } from "@hub/web-kit/store";
import { createPlantes } from "./api/plantes.ts";
import { aiFrom } from "./claude/claude.ts";
import { r2Blobs, type R2Like } from "./store/blobs.ts";

interface WorkerEnv {
  DB: D1Like;
  PHOTOS?: R2Like;
  PLANTES_ORIGIN?: string;
  ANTHROPIC_API_KEY?: string;
  PLANTES_ID_MODEL?: string;
  PLANTES_DIAG_MODEL?: string;
  PLANTES_CHAT_MODEL?: string;
  PLANTES_AI_DAILY_CAP?: string;
}

/** The page's policy, the Node server's: images from blobs too. */
const CSP = cspWith({ "img-src": ["blob:"] });

// The kit's Workers entry: PLANTES_ORIGIN checked as an origin, D1 from the binding DB, the page's guards added.
export default workerEntry<WorkerEnv>({
  originVar: "PLANTES_ORIGIN",
  csp: CSP,
  create: ({ db, origin, env }) =>
    createPlantes({
      db,
      blobs: env.PHOTOS ? r2Blobs(env.PHOTOS) : undefined,
      auth: { mode: "passkey", origin },
      ai: aiFrom({ ...env } as unknown as Record<string, string | undefined>),
    }),
});
