// Plantes' API client (SPEC §5.2, §5.3): the user API, a copy of the last plants kept in the browser, and the queue
// of the round's events. A check, a weighing or a note is applied at once on the copy by the shared care rules, queued
// with its own id, and sent to POST /api/events; the server applies each id once, so a queue sent twice is harmless.
// Every other write needs the network. Tested by tests/web.test.ts.

export class ApiError extends Error {
  constructor(status, message, field) {
    super(message);
    this.status = status; // 0 when the network or the server did not answer
    this.field = field;
  }
}

const SNAPSHOT = 'plantes:snapshot';
const OUTBOX = 'plantes:outbox';

/**
 * deps.care: the shared rules (/core/care.js: applyCheck, waterLeft, isDue, plantMl, seasonalInterval); deps.today: the household's day
 * for its time zone (/core/days.js todayIn); fetch, storage, base, timeoutMs, now, newId: replaceable in the tests.
 * @param {any} deps
 */
export function createApi({ care, today, fetch = globalThis.fetch.bind(globalThis), storage = globalThis.localStorage, base = '', timeoutMs = 8000, now = () => new Date(), newId } = {}) {
  /**
   * A JSON call; with `raw`, the body is sent as it is under its own content type (a photo). `slow`: a Claude call,
   * which may take a minute or more (its answer is thought, then checked).
   */
  async function call(method, path, body, raw, slow = false) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), slow ? timeoutMs * 20 : raw ? timeoutMs * 4 : timeoutMs);
    let res;
    try {
      res = await fetch(base + path, {
        method,
        credentials: 'same-origin',
        headers: raw ? { 'content-type': raw } : body === undefined ? {} : { 'content-type': 'application/json' },
        body: raw ? body : body === undefined ? undefined : JSON.stringify(body),
        signal: ctl.signal,
      });
    } catch {
      throw new ApiError(0, 'hors ligne : le serveur ne répond pas');
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 204) return null;
    let data = null;
    try {
      data = await res.json();
    } catch {
      /* a body that is not JSON */
    }
    if (!res.ok) throw new ApiError(res.status, (data && data.error) || `erreur ${res.status}`, data && data.field);
    return data;
  }

  const read = (key, fallback) => {
    try {
      const v = JSON.parse(storage.getItem(key));
      return v ?? fallback;
    } catch {
      return fallback;
    }
  };
  const write = (key, v) => {
    try {
      storage.setItem(key, JSON.stringify(v));
    } catch {
      /* storage full or refused: the app still works online */
    }
  };

  let snap = read(SNAPSHOT, null);
  const outbox = () => read(OUTBOX, []);

  /**
   * The plant as the server would answer it on `day`: the rules' derived fields computed again, in the household's
   * hemisphere for the seasons (SPEC §3.6, `off` when the settings do not say).
   */
  function derive(p, day, hemisphere) {
    const eau = care.waterLeft(p, day, p.lastWeighing ?? null, hemisphere, p.lastReading ?? null);
    return { ...p, ml: care.plantMl(p), eau, due: care.isDue(p, day), intervalSaison: care.seasonalInterval(p.interval, day, hemisphere) };
  }

  /** The queued events applied on the server's plants, in order: what the page shows until the queue is sent. */
  function withQueue(plants, settings) {
    const day = today(settings.timeZone);
    const hemisphere = (settings.saison && settings.saison.hemisphere) || 'off';
    const byId = new Map(plants.map((p) => [p.id, p]));
    for (const e of outbox()) {
      const p = byId.get(e.plantId);
      if (!p) continue;
      if (e.type === 'water' || e.type === 'check_wet') {
        if (p.lastCheck && e.date < p.lastCheck) continue;
        byId.set(p.id, care.applyCheck(p, e.type === 'water' ? e.feedback : 'wet', e.date, hemisphere).plant);
      } else if (e.type === 'weigh') {
        byId.set(p.id, { ...p, lastWeighing: { date: e.date, poids: e.poids } });
      }
    }
    return plants.map((p) => derive(byId.get(p.id), day, hemisphere));
  }

  const view = (offline) => ({
    plants: withQueue(snap.plants, snap.settings),
    settings: snap.settings,
    me: snap.me,
    savedAt: snap.savedAt,
    pending: outbox().length,
    offline,
  });

  const api = {
    /**
     * The plants, the settings and who is signed in. Sends the queue first. Online: fresh, kept as the copy. Offline
     * (no answer, a 5xx): the copy, the queue applied on it. A 401 or another refusal is thrown.
     */
    async load() {
      try {
        try {
          await api.flush();
        } catch (e) {
          // the queue refused whole (a 403 of a read-only copy, a 400): the plants still load, the queue stays pending;
          // no answer, a 5xx or a sign-in to do go on as before
          if (!(e instanceof ApiError) || e.status === 0 || e.status >= 500 || e.status === 401) throw e;
        }
        const [me, plants, settings] = await Promise.all([call('GET', '/auth/me'), call('GET', '/api/plants'), call('GET', '/api/settings')]);
        snap = { me, plants, settings, savedAt: now().toISOString() };
        write(SNAPSHOT, snap);
        return view(false);
      } catch (e) {
        if (e instanceof ApiError && (e.status === 0 || e.status >= 500) && snap) return view(true);
        throw e;
      }
    },

    /** The page's current view from the copy, without the network. */
    current: () => (snap ? view(false) : null),

    /**
     * Notes an event at once: queued with its own id, applied on the copy; then tries to send the queue. Answers the
     * plant before and after, and whether the queue reached the server.
     */
    async record(event) {
      if (!snap) throw new ApiError(0, 'hors ligne : rien n’est chargé');
      const day = today(snap.settings.timeZone);
      const e = { id: (newId ?? (() => crypto.randomUUID()))(), date: day, ...event };
      const before = view(false).plants.find((p) => p.id === e.plantId);
      write(OUTBOX, [...outbox(), e]);
      const after = view(false).plants.find((p) => p.id === e.plantId);
      let sent = true;
      try {
        await api.flush();
      } catch (err) {
        if (!(err instanceof ApiError && (err.status === 0 || err.status >= 500))) throw err;
        sent = false;
      }
      return { before, after, sent, event: e };
    },

    /**
     * Sends the queue. Applied, duplicate and refused events leave it (a refused one would be refused again); the
     * server's plants replace the copy's. Answers the refused ones.
     */
    async flush() {
      const queue = outbox();
      if (!queue.length) return [];
      const res = await call('POST', '/api/events', { events: queue });
      const done = new Set(res.results.map((r) => r.id));
      write(OUTBOX, outbox().filter((e) => !done.has(e.id)));
      if (snap) {
        const fresh = new Map(res.plants.map((p) => [p.id, p]));
        snap = { ...snap, plants: snap.plants.map((p) => fresh.get(p.id) ?? p) };
        write(SNAPSHOT, snap);
      }
      return res.results.filter((r) => r.status === 'refused');
    },

    /** Who is signed in: {mode, user, passkeys}; a 401 when nobody is (passkey mode). */
    me: () => call('GET', '/auth/me'),
    authPost: (path, body = {}) => call('POST', `/auth/${path}`, body),
    logout: () => call('POST', '/auth/logout'),
    deleteAccount: () => call('DELETE', '/api/account'),
    /** Forgets the copy and the queue (after a sign-out or an erasure: they were that account's). */
    forget() {
      snap = null;
      try {
        storage.removeItem(SNAPSHOT);
        storage.removeItem(OUTBOX);
      } catch {
        /* nothing kept */
      }
    },

    addPlant: (p) => call('POST', '/api/plants', p),
    patchPlant: (id, patch) => call('PATCH', `/api/plants/${encodeURIComponent(id)}`, patch),
    deletePlant: (id) => call('DELETE', `/api/plants/${encodeURIComponent(id)}`),
    events: (id) => call('GET', `/api/plants/${encodeURIComponent(id)}/events`),
    /** The link a plant's pot label opens: {url}. */
    label: (id) => call('GET', `/api/plants/${encodeURIComponent(id)}/label`),
    clearSamples: () => call('POST', '/api/samples/clear'),
    /** A plant's follow-up photos, the newest first: [{id, date, width, height, url}]. */
    photos: (id) => call('GET', `/api/plants/${encodeURIComponent(id)}/photos`),
    /**
     * Sends a photo (a JPEG Blob, already resized): needs the network, like every write but the round's (SPEC §5.3);
     * offline it throws an ApiError of status 0 and the page keeps the capture to send again.
     */
    uploadPhoto: (id, blob) => call('POST', `/api/plants/${encodeURIComponent(id)}/photos`, blob, blob.type || 'image/jpeg'),
    deletePhoto: (photoId) => call('DELETE', `/api/photos/${encodeURIComponent(photoId)}`),
    patchSettings: (patch) => call('PATCH', '/api/settings', patch),
    /** The daily reminder: {publicKey, devices} (the server's VAPID key, null when not set up, and this account's devices). */
    push: () => call('GET', '/api/push'),
    addPush: (sub) => call('POST', '/api/push', sub),
    removePush: (endpoint) => call('DELETE', '/api/push', { endpoint }),
    testPush: () => call('POST', '/api/push/test'),
    /** Maison's zones as the server last read them (SPEC §5.9): {enabled, ok, why, at, zones}. */
    maisonZones: () => call('GET', '/api/maison/zones'),
    /** The Claude features on this server (SPEC §6): {enabled, why, cap, used}. */
    ai: () => call('GET', '/api/ai'),
    /** Identifies the plant on a photo (a resized JPEG): {candidats, arrosageJours, lumiere, toxique, conseil}. */
    identify: (blob) => call('POST', '/api/identify', blob, blob.type || 'image/jpeg', true),
    /** Reads a follow-up photo for pests, rot or sunburn (SPEC §6.1): {etat, problemes, aFaire, resume, date}. */
    diagnose: (photoId) => call('POST', `/api/photos/${encodeURIComponent(photoId)}/diagnosis`, undefined, undefined, true),
    /** Asks Claude about a plant (SPEC §6.2): the conversation's turns, the last one the question → {reply}. */
    chat: (id, messages) => call('POST', `/api/plants/${encodeURIComponent(id)}/chat`, { messages }, undefined, true),
    /** The stock and its shopping list (SPEC §5.10): {items, courses}; its writes need the network. */
    stock: () => call('GET', '/api/stock'),
    addStock: (item) => call('POST', '/api/stock', item),
    patchStock: (id, patch) => call('PATCH', `/api/stock/${encodeURIComponent(id)}`, patch),
    deleteStock: (id) => call('DELETE', `/api/stock/${encodeURIComponent(id)}`),
    /** The health record (SPEC §5.12): a plant's episodes → {episodes}; the household's in progress → {episodes}. */
    episodes: (id) => call('GET', `/api/plants/${encodeURIComponent(id)}/episodes`),
    openEpisodes: () => call('GET', '/api/episodes'),
    /** Opens an episode {mal?, nom?, debut?, revoir?, note?, source?, photoId?} → {episode, plant}; needs the network. */
    addEpisode: (id, episode) => call('POST', `/api/plants/${encodeURIComponent(id)}/episodes`, episode),
    /** Follows an episode {note?, revoir?, statut?, nom?} → {episode, plant}. */
    patchEpisode: (id, patch) => call('PATCH', `/api/episodes/${encodeURIComponent(id)}`, patch),
    deleteEpisode: (id) => call('DELETE', `/api/episodes/${encodeURIComponent(id)}`),
    /** The shared household (SPEC §5.11): {id, name, role, invites, members, invitations}. */
    /** A Bluetooth sensor's reading of a plant (SPEC §3.7) → {reading, plant}; needs the network. */
    addReading: (id, reading) => call('POST', `/api/plants/${encodeURIComponent(id)}/readings`, reading),
    household: () => call('GET', '/api/household'),
    invite: (role = 'member') => call('POST', '/api/household/invitations', { role }),
    revokeInvite: (id) => call('DELETE', `/api/household/invitations/${encodeURIComponent(id)}`),
    setRole: (userId, role) => call('PATCH', `/api/household/members/${encodeURIComponent(userId)}`, { role }),
    removeMember: (userId) => call('DELETE', `/api/household/members/${encodeURIComponent(userId)}`),
    invitation: (token) => call('GET', `/api/invitations/${encodeURIComponent(token)}`),
    acceptInvitation: (token) => call('POST', `/api/invitations/${encodeURIComponent(token)}/accept`),
  };
  return api;
}
