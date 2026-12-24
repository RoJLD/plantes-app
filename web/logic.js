// The page's pure helpers (no DOM, no network): words, dates, the views of the round and the collection, the drawn
// plant of the prototype. The care rules themselves are the shared core's (/core/care.js). Tested by tests/web.test.ts.

export const LUM = { faible: 'lumière faible', moyenne: 'lumière moyenne', forte: 'lumière forte' };
export const MATERIALS = ['plastique', 'terre cuite', 'céramique'];

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Text made safe for HTML. */
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

/** A local day `YYYY-MM-DD` as « lun. 7 déc. » (read on the calendar, not as a UTC instant). */
export function fmtDay(day) {
  const [y, m, d] = String(day).split('-').map(Number);
  if (!y || !m || !d) return '';
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}

/** Calendar days from `from` to `to`, both `YYYY-MM-DD`. */
export function dayDiff(from, to) {
  const t = (s) => {
    const [y, m, d] = String(s).split('-').map(Number);
    return Date.UTC(y, m - 1, d) / 864e5;
  };
  return t(to) - t(from);
}

/** « À vérifier aujourd’hui », « Vérif demain » or « Vérif dans N j ». */
export function whenLabel(nextCheck, today) {
  const n = dayDiff(today, nextCheck);
  return n <= 0 ? 'À vérifier aujourd’hui' : n === 1 ? 'Vérif demain' : `Vérif dans ${n} j`;
}

/** The header's line: « 5 plantes · 2 à vérifier aujourd’hui ». */
export function summary(plants) {
  if (!plants.length) return 'Aucune plante pour l’instant';
  const due = plants.filter((p) => p.due).length;
  return `${plants.length} plante${plants.length > 1 ? 's' : ''} · ${due} à vérifier aujourd’hui`;
}

/** The round of the day: the plants due, the next check first; and the next plant to come when none is due. */
export function roundView(plants) {
  const byNext = [...plants].sort((a, b) => (a.nextCheck < b.nextCheck ? -1 : a.nextCheck > b.nextCheck ? 1 : a.nom.localeCompare(b.nom)));
  const due = byNext.filter((p) => p.due);
  return { due, next: due.length ? null : byNext.find((p) => !p.due) ?? null };
}

/** The rooms named by the plants, sorted, for the filter. */
export const rooms = (plants) => [...new Set(plants.map((p) => p.piece).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'));

/** The collection: the plants of one room (all when `room` is empty), the next check first. */
export function collectionView(plants, room) {
  return plants.filter((p) => !room || p.piece === room).sort((a, b) => (a.nextCheck < b.nextCheck ? -1 : a.nextCheck > b.nextCheck ? 1 : 0));
}

/**
 * The card's repotting advice (SPEC §3.8, the API's `rempoter`): its title, its reasons, and one line with the pot and
 * when; null without advice.
 */
export function repotView(advice) {
  if (!advice) return null;
  const title = advice.level === 'rempoter' ? 'À rempoter' : advice.level === 'verifier' ? 'Peut-être à l’étroit' : 'Bouture';
  const pot = advice.pot ? `un pot de ${advice.pot.min} à ${advice.pot.max} cm` : '';
  const line = advice.level === 'bouture'
    ? ''
    : advice.level === 'verifier'
      ? `Si c’est le cas : ${pot}, ${advice.when}.`
      : `Donne-lui ${pot} (pas plus grand d’un coup : trop de terre reste humide), ${advice.when}.`;
  return { title, lines: advice.why, advice: line };
}

/** The water gauge: its percent, whether it is low (under 25 %), and its line. */
export function gaugeView(eau) {
  const pct = Math.round((eau?.level ?? 0) * 100);
  return { pct, low: (eau?.level ?? 0) < 0.25, text: `Eau restante ≈ ${pct} % · ${eau?.source ?? 'estimé'}` };
}

/** A line of the history. */
export function eventLine(e) {
  switch (e.type) {
    case 'water':
      return `${e.feedback === 'dry' ? 'Trop sec' : 'À point'}, arrosée${e.ml ? ` (${e.ml} ml)` : ''}`;
    case 'check_wet':
      return 'Encore humide, pas arrosée';
    case 'weigh':
      return `Pesée : ${e.poids} g`;
    case 'photo':
      return 'Photo de suivi';
    default:
      return e.texte || 'Note';
  }
}

/** What the toast says after a check, from the plant before and after (the core's rules applied). */
export function checkToast(kind, before, after) {
  if (kind === 'wet') return `Rien à faire. Revérif dans 2 j, intervalle appris : ${after.interval} j`;
  const days = after.intervalSaison ?? after.interval;
  if (kind === 'dry') return `Arrosée. Vérif plus tôt la prochaine fois : ${days} j`;
  return `Arrosée. Prochaine vérif dans ${days} j`;
}

// --- the stock and the shopping list (SPEC §5.10) ---

export const STOCK_CATEGORIES = { terreau: 'Terreau', engrais: 'Engrais', pot: 'Pots', autre: 'Autre' };
const numFr = (n) => String(Math.round(Number(n) * 1000) / 1000).replace('.', ',');
const amount = (n, unite) => `${numFr(n)}${unite ? ` ${unite}` : ''}`;

/** An item's line: « reste 4 L · à racheter sous 5 L ». */
export const stockLine = (i) => `reste ${amount(i.quantite, i.unite)} · à racheter à ${amount(i.seuil, i.unite)} ou moins`;

/** The items by category, in the categories' order, each group with its label; empty groups left out. */
export function stockGroups(items) {
  return Object.keys(STOCK_CATEGORIES)
    .map((k) => ({ key: k, label: STOCK_CATEGORIES[k], items: (items || []).filter((i) => i.categorie === k) }))
    .filter((g) => g.items.length);
}

/** The shopping list as text, to copy or share: a line per item at or under its threshold; empty when none. */
export function coursesText(courses) {
  if (!courses || !courses.length) return '';
  return ['Courses pour les plantes :', ...courses.map((i) => `- ${i.nom} (reste ${amount(i.quantite, i.unite)})`)].join('\n');
}

// --- the seasons (SPEC §3.6) ---

/** The household's seasons setting, as « Compte » lists it. */
export const SEASONS = { auto: 'Automatiques (d’après le fuseau horaire)', nord: 'Hémisphère nord', sud: 'Hémisphère sud', off: 'Sans saisons' };
const factorText = (f) => `× ${String(f).replace('.', ',')}`;

/**
 * What today's season does, from the settings' `saison` {hemisphere, season, factor}: « Hiver (hémisphère nord) : les
 * intervalles appris sont allongés (× 1,25). », and so on; empty before the settings are known.
 */
export function seasonLine(saison) {
  if (!saison) return '';
  if (!saison.season) return 'Sans saisons : la vérification suit l’intervalle appris.';
  const head = `${saison.season.charAt(0).toUpperCase()}${saison.season.slice(1)} (hémisphère ${saison.hemisphere === 'sud' ? 'sud' : 'nord'})`;
  if (saison.factor > 1) return `${head} : les intervalles appris sont allongés (${factorText(saison.factor)}).`;
  if (saison.factor < 1) return `${head} : les intervalles appris sont raccourcis (${factorText(saison.factor)}).`;
  return `${head} : les intervalles appris s’appliquent tels quels.`;
}

/** On a plant's card: « (7 j appris, × 1,25 en hiver) » when the season changes its interval; empty otherwise. */
export function intervalNote(p, saison) {
  if (!saison || !saison.season || p.intervalSaison === undefined || p.intervalSaison === p.interval) return '';
  return ` (${p.interval} j appris, ${factorText(saison.factor)} en ${saison.season})`;
}

// --- the identification by photo (SPEC §6) ---

/**
 * The add screen's photo block, from its state {url, res, pick, busy, msg} and GET /api/ai: « Prendre ou choisir une
 * photo » (a file input: on a phone it offers the camera app), the photo, « Identifier la plante » when Claude is on
 * here, else why the species is typed by hand, and the candidates to pick with their confidence.
 */
export function identifyHtml(add, ai) {
  const on = Boolean(ai && ai.enabled);
  const cands = (add.res && add.res.candidats) || [];
  const photo = add.url ? `<span class="art" style="width:120px;height:120px;flex:none"><img src="${esc(add.url)}" alt="La photo de la plante"></span>` : '';
  const pick = `<label class="btn${add.url ? ' ghost' : ''} file">${add.url ? 'Changer de photo' : 'Prendre ou choisir une photo'}<input class="vh" type="file" accept="image/*" data-f="addPhoto"></label>`;
  const ident = add.url && on ? `<button class="btn" data-a="ident"${add.busy ? ' disabled' : ''}>${add.busy ? 'Identification…' : add.res ? 'Relancer l’identification' : 'Identifier la plante'}</button>` : '';
  const off = ai && !on ? '<p class="meta">L’identification par photo n’est pas activée sur ce serveur : renseigne l’espèce à la main.</p>' : '';
  const chips = cands.length
    ? `<p class="meta" style="margin:12px 0 6px">Choisis l’espèce :</p><div class="row chips" style="margin:0">${cands.map((c, i) => `<button class="${i === add.pick ? 'on' : ''}" data-a="pick" data-i="${i}">${esc(c.espece)} <small>${Math.round(c.confiance * 100)} %</small></button>`).join('')}</div>`
    : '';
  return `<div class="sec" style="border-top:0;margin-top:0;padding-top:0"><div class="row">${photo}${pick}${ident}</div>${off}${add.msg ? `<p class="meta">${esc(add.msg)}</p>` : ''}${chips}</div>`;
}

/** What the page says when the identification fails (the API's status). */
export function identifyFailure(e) {
  const s = e && e.status;
  if (s === 0) return 'Hors ligne : l’identification demande le réseau.';
  if (s === 429) return 'Plus d’identification aujourd’hui (limite du jour atteinte) : renseigne l’espèce à la main.';
  if (s === 503) return 'L’identification par photo n’est pas activée sur ce serveur : renseigne l’espèce à la main.';
  return 'Identification impossible : renseigne l’espèce à la main.';
}

/** What the page says when another Claude feature fails: `what` is « Le diagnostic », « Le chat »… */
export function aiFailure(e, what) {
  const s = e && e.status;
  if (s === 0) return `Hors ligne : ${what.toLowerCase()} demande le réseau.`;
  if (s === 429) return `${what} n’est plus disponible aujourd’hui (limite du jour atteinte).`;
  if (s === 503) return `${what} n’est pas activé sur ce serveur (pas de clé Claude).`;
  if (s === 404) return 'Cette photo n’existe plus.';
  return `${what} n’a pas abouti : réessaie plus tard.`;
}

// --- the chat with Claude about a plant (SPEC §6.2) ---

/** The turns sent: the last 20 at most, starting with a question (the API's limit). */
export function chatWindow(turns) {
  let w = turns.slice(-20);
  if (w.length && w[0].role !== 'user') w = w.slice(1);
  return w;
}

/** The conversation as the card shows it, « … » while the answer is awaited; a hint when it is empty. */
export function chatHtml(turns, busy) {
  if (!turns.length && !busy) return '<p class="meta" style="margin:0">Pose une question sur cette plante : Claude lit sa fiche, son historique et sa dernière photo.</p>';
  const lines = turns.map((t) => `<li class="${t.role === 'user' ? 'q' : 'a'}"><b>${t.role === 'user' ? 'Toi' : 'Claude'}</b><span>${esc(t.content)}</span></li>`).join('');
  return `<ul class="log chat">${lines}${busy ? '<li class="a"><b>Claude</b><span class="meta">…</span></li>' : ''}</ul>`;
}

// --- the diagnosis of a follow-up photo (SPEC §6.1) ---

const ETAT = { saine: 'Plante saine', 'à surveiller': 'À surveiller', malade: 'Malade' };

/** A diagnosis as the card shows it: the state, the likely problems and what to do, and that it is only advice. */
export function diagnosisHtml(d) {
  if (!d) return '';
  const probs = (d.problemes || []).map((p) => `<li><b>${esc(p.nom)}</b><span>${Math.round(p.confiance * 100)} %${p.signes ? ` · ${esc(p.signes)}` : ''}</span></li>`).join('');
  const steps = (d.aFaire || []).map((s) => `<li>${esc(s)}</li>`).join('');
  return `<div class="scan diag ${d.etat === 'malade' ? 'bad' : d.etat === 'saine' ? 'ok' : ''}"><b>${esc(ETAT[d.etat] || d.etat)}</b>${d.resume ? ` : ${esc(d.resume)}` : ''}
 ${probs ? `<ul class="log">${probs}</ul>` : ''}${steps ? `<p style="margin:8px 0 4px"><b>À faire</b></p><ol style="margin:0;padding-left:20px">${steps}</ol>` : ''}
 <p class="meta" style="margin:8px 0 0;color:inherit">Avis de Claude d’après la photo, à vérifier de près ; noté dans l’historique.</p></div>`;
}

/**
 * What the identification adds to a new plant (POST /api/plants): the typical waterings for its first interval, its
 * toxicity and advice; the Latin name only while the species is still the candidate's (typed over, it is the user's).
 */
export function newPlantFromIdentification(res, pick, espece) {
  if (!res) return {};
  const c = (res.candidats || [])[pick];
  const out = { arrosageJours: res.arrosageJours ?? null, toxique: typeof res.toxique === 'boolean' ? res.toxique : null, conseil: res.conseil || '' };
  if (c && c.espece === espece) out.latin = c.latin || '';
  return out;
}

// --- a Bluetooth soil sensor (SPEC §3.7) ---

const fr1 = (n) => String(Math.round(n * 10) / 10).replace('.', ',');

/** A reading as the card says it: « 34 % d’humidité, 1 200 lux, 21,5 °C, 350 µS/cm, pile 87 % (lun. 7 déc., Flower care) ». */
export function readingLine(r) {
  if (!r) return '';
  const parts = [`${r.humidite} % d’humidité`];
  if (typeof r.lux === 'number') parts.push(`${r.lux.toLocaleString('fr-FR')} lux`);
  if (typeof r.temp === 'number') parts.push(`${fr1(r.temp)} °C`);
  if (typeof r.ec === 'number') parts.push(`${r.ec} µS/cm`);
  if (typeof r.batterie === 'number') parts.push(`pile ${r.batterie} %`);
  return `${parts.join(', ')} (${fmtDay(r.date)}${r.capteur ? `, ${r.capteur}` : ''})`;
}

// --- the shared household (SPEC §5.11) ---

/** The token an invitation's link carries: `/i/<token>` → `<token>`; null for any other path. */
export function invitationToken(pathname) {
  const m = /^\/i\/([A-Za-z0-9_-]{20,100})\/?$/.exec(String(pathname || ''));
  return m ? m[1] : null;
}

const ROLE = { owner: 'propriétaire', member: 'membre' };

/**
 * « Foyer partagé » in « Compte », from GET /api/household and the caller's user id: the members and their roles,
 * what an owner may do (invite, promote, remove, withdraw an invitation), « Quitter le foyer » for the others, and the
 * link just made (`link`); in the local mode, why there is none. The last owner is not offered to leave.
 * @param {any} h
 * @param {string | null | undefined} me
 * @param {string | null} [link]
 */
export function householdHtml(h, me, link = null) {
  if (!h) return '';
  if (!h.invites) return '<div class="sec"><h3>Foyer partagé</h3><p class="meta" style="margin:0">Partager le foyer demande les comptes (passkeys) : en mode local, Plantes n’a qu’un utilisateur.</p></div>';
  const owner = h.role === 'owner';
  const several = h.members.length > 1 && !(owner && h.members.filter((m) => m.role === 'owner').length === 1);
  const members = h.members.map((m) => {
    const self = m.userId === me;
    const acts = [];
    if (owner && !self) {
      acts.push(m.role === 'owner'
        ? `<button class="mini" data-a="hhRole" data-u="${esc(m.userId)}" data-r="member">Rendre membre</button>`
        : `<button class="mini" data-a="hhRole" data-u="${esc(m.userId)}" data-r="owner">Rendre propriétaire</button>`);
      acts.push(`<button class="mini" data-a="hhRemove" data-u="${esc(m.userId)}">Retirer</button>`);
    }
    if (self && several) acts.push(`<button class="mini" data-a="hhRemove" data-u="${esc(m.userId)}">Quitter le foyer</button>`);
    return `<li><span><b>${esc(m.displayName)}${self ? ' (toi)' : ''}</b><small class="meta">${ROLE[m.role] || m.role}</small></span><span class="qty">${acts.join('')}</span></li>`;
  }).join('');
  const pending = (h.invitations || []).map((i) => `<li><span><b>Invitation ${ROLE[i.role] || i.role}</b><small class="meta">valable jusqu’au ${esc(fmtDay(i.expiresAt.slice(0, 10)))}</small></span><span class="qty"><button class="mini" data-a="hhRevoke" data-i="${esc(i.id)}">Annuler</button></span></li>`).join('');
  return `<div class="sec"><h3>Foyer partagé</h3><p class="meta" style="margin:0 0 6px">Les membres font la tournée des mêmes plantes ; chacun garde son rappel.</p>
 <ul class="log stk">${members}${pending}</ul>
 ${owner ? `<div class="row"><button class="btn ghost" data-a="hhInvite">Inviter quelqu’un</button></div>` : ''}
 ${link ? `<p class="meta">Lien d’invitation, valable 7 jours et une seule fois : envoie-le à la personne, elle l’ouvre et se connecte avec sa passkey.</p><div class="row"><input class="f" id="hh-link" readonly value="${esc(link)}" aria-label="Lien d’invitation" style="flex:1"><button class="btn ghost" data-a="hhShare">${'share' in globalThis.navigator ? 'Partager' : 'Copier'}</button></div>` : ''}</div>`;
}

/** The question an invitation's link asks, from GET /api/invitations/:token. */
export function joinHtml(inv) {
  const by = inv.invitedBy ? `${esc(inv.invitedBy)} t’invite` : 'Tu es invité·e';
  return `<h2 id="dt" style="padding-right:48px">Rejoindre « ${esc(inv.householdName)} »</h2>
 <p>${by} comme ${ROLE[inv.role] || inv.role}. Vous ferez la tournée des mêmes plantes.</p>
 <p class="meta">Tes plantes, leur historique, leurs photos et ton stock viennent avec toi ; les exemples restent derrière.</p>
 <div class="row"><button class="btn" data-a="hhJoin">Rejoindre le foyer</button><button class="btn ghost" data-a="hhLater">Plus tard</button></div>`;
}

/** The plant a pot label's link names: `/p/<id>` → `<id>`; null for any other path. */
export function scannedPlantId(pathname) {
  const m = /^\/p\/([^/?#]+)\/?$/.exec(String(pathname || ''));
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return null;
  }
}

/** A new event id for the offline queue (the server applies an id once). */
export function eventId(rand = () => Math.random()) {
  if (globalThis.crypto && typeof globalThis.crypto.randomUUID === 'function') return globalThis.crypto.randomUUID();
  let s = 'evt-';
  for (let i = 0; i < 24; i++) s += 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(rand() * 36)];
  return s;
}

// --- follow-up photos (SPEC §2 #6) ---

/** The long side a photo is resized to before it is sent (the brief: about 1000 px). */
export const PHOTO_SIDE = 1000;
/** The frame of a first photo (no previous one to match): portrait, as a plant stands. */
export const DEFAULT_ASPECT = 3 / 4;

/** A width and height scaled so the long side is at most `max` (never enlarged), in whole pixels. */
export function fitSize(w, h, max = PHOTO_SIDE) {
  const k = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/** The part of a `sw` × `sh` frame that `object-fit: cover` shows in a box of ratio `aspect` (width / height). */
export function coverCrop(sw, sh, aspect) {
  if (sw / sh > aspect) {
    const w = Math.round(sh * aspect);
    return { sx: Math.round((sw - w) / 2), sy: 0, sw: w, sh };
  }
  const h = Math.round(sw / aspect);
  return { sx: 0, sy: Math.round((sh - h) / 2), sw, sh: h };
}

/** The frame a new photo is taken in: the previous photo's, so the same shot lines up; else portrait. */
export const photoAspect = (previous) => (previous && previous.width > 0 && previous.height > 0 ? previous.width / previous.height : DEFAULT_ASPECT);

/**
 * The before/after pair of a plant's photos (newest first, as the API answers): the ids chosen when they are still
 * there, else the oldest and the newest; null with fewer than two photos.
 */
export function comparePair(photos, beforeId, afterId) {
  if (!photos || photos.length < 2) return null;
  const find = (id) => photos.find((p) => p.id === id);
  const before = find(beforeId) || photos[photos.length - 1];
  let after = find(afterId) || photos[0];
  if (after.id === before.id) after = photos.find((p) => p.id !== before.id);
  return { before, after };
}

/** A photo's caption: its day, and how long after the oldest one it was taken. */
export function photoCaption(photo, oldest) {
  const d = oldest ? dayDiff(oldest.date, photo.date) : 0;
  return `${fmtDay(photo.date)}${d > 0 ? ` · J+${d}` : ''}`;
}

/** The image of a plant on its tile and its card: its latest photo's url, or null for the drawn plant. */
export const photoSrc = (p) => (p && p.photoId ? `/api/photos/${encodeURIComponent(p.photoId)}` : null);

// --- the drawn plant (the prototype's), by kind of species ---

export function kind(text) {
  const s = String(text || '').toLowerCase();
  return /sansev|trifasc|langue/.test(s) ? 'san' : /monstera/.test(s) ? 'mon' : /pothos|epipremnum|philodendron|lierre/.test(s) ? 'pot' : /calathea|maranta|goeppertia/.test(s) ? 'cal' : /ficus/.test(s) ? 'fic' : 'gen';
}

/**
 * The daily reminder (« Rappel du jour », in « Compte », SPEC §5.6): its hour, this device's state and the account's
 * devices; empty before it is known.
 * @param {{time: string, publicKey: string | null, supported: boolean, permission: string, subscribed: boolean,
 *   devices: {id: string, deviceLabel: string | null, createdAt: string, lastSentAt: string | null}[]} | null | undefined} r
 */
export function reminderHtml(r) {
  if (!r) return '';
  const devices = r.devices.map((d) => `<li><b>${esc(d.deviceLabel || 'Appareil')}</b><span>depuis le ${esc(fmtDay(d.createdAt.slice(0, 10)))}${d.lastSentAt ? `, dernier envoi le ${esc(fmtDay(d.lastSentAt.slice(0, 10)))}` : ''}</span></li>`).join('');
  const here = !r.publicKey ? '<p class="meta">Les rappels ne sont pas encore configurés sur ce serveur (README, « Rappel du jour »).</p>'
    : !r.supported ? '<p class="meta">Ce navigateur ne reçoit pas de notifications ici : il faut l’adresse https de Plantes, et sur iPhone l’app ajoutée à l’écran d’accueil.</p>'
    : r.subscribed ? '<p class="meta">Activé sur cet appareil.</p><div class="row"><button class="btn ghost" data-a="pushTest">Envoyer un essai</button><button class="btn ghost" data-a="pushOff">Désactiver sur cet appareil</button></div>'
    : r.permission === 'denied' ? '<p class="meta">Les notifications sont refusées pour Plantes dans les réglages du navigateur ; autorise-les puis reviens ici.</p>'
    : '<div class="row"><button class="btn" data-a="pushOn">Activer sur cet appareil</button></div>';
  return `<div class="sec"><h3>Rappel du jour</h3><p class="meta">Une notification par jour à l’heure choisie, « Tournée : N plantes ». Aucune quand il n’y a rien à vérifier.</p>
 <div class="fm"><label>Heure du rappel<input id="r-time" type="time" step="300" value="${esc(r.time)}"></label></div>
 ${here}
 ${devices ? `<p class="meta" style="margin-bottom:0">Appareils qui le reçoivent :</p><ul class="log">${devices}</ul>` : ''}</div>`;
}

const num1 = (n) => String(Math.round(n * 10) / 10).replace('.', ',');

/**
 * The card's « Zone Maison » (SPEC §5.9) from the plant and GET /api/maison/zones: null when the link is off or
 * knows no zone; else the list's options (« D'après la pièce » first, the plant's zone selected), whether the plant
 * is linked to a zone Maison lists, and the line that says what Maison knows of it.
 * @param {{zoneId?: string | null}} p
 * @param {{enabled: boolean, zones: any[]} | null} maison
 */
export function zoneView(p, maison) {
  if (!maison || !maison.enabled || !maison.zones || !maison.zones.length) return null;
  const zone = maison.zones.find((z) => z.zoneId === p.zoneId) || null;
  const options = [{ value: '', label: 'D’après la pièce', selected: !zone }].concat(
    maison.zones.map((z) => ({ value: z.zoneId, label: z.piece && z.piece !== z.nom ? `${z.piece} · ${z.nom}` : z.nom, selected: zone === z })),
  );
  if (!zone) return { options, linked: false, line: p.zoneId ? 'Cette zone n’existe plus dans Maison.' : 'Aucune zone de Maison ne correspond à cette pièce : choisis-en une.' };
  const parts = [`${LUM[zone.lumiere] || zone.lumiere} d’après Maison (${num1(zone.heuresSoleil)} h de soleil par jour ce mois)`];
  if (typeof zone.temp === 'number') parts.push(`${num1(zone.temp)} °C`);
  if (typeof zone.humidite === 'number') parts.push(`${num1(zone.humidite)} % d’humidité`);
  const read = zone.mesures && (zone.mesures.temp || zone.mesures.humidite);
  const line = parts.join(', ') + (read ? ` (relevé du ${fmtDay(read.date)})` : '') + '.';
  return { options, linked: true, line: line.charAt(0).toUpperCase() + line.slice(1) };
}

/** Each leaf: x, y, radii and angle. @type {Record<string, [number, number, number, number, number][]>} */
const LEAVES = {
  mon: [[34, 36, 15, 12, -30], [64, 30, 16, 13, 25], [50, 20, 13, 11, 0], [40, 52, 11, 9, -50], [66, 50, 11, 9, 40]],
  cal: [[38, 34, 8, 17, -25], [50, 26, 8, 18, 0], [62, 34, 8, 17, 25], [44, 46, 7, 13, -45], [58, 46, 7, 13, 45]],
  pot: [[30, 58, 6, 5, -20], [24, 70, 5, 4, -40], [70, 58, 6, 5, 20], [76, 70, 5, 4, 40], [42, 44, 7, 6, -10], [58, 44, 7, 6, 10], [50, 36, 7, 6, 0]],
  fic: [[50, 18, 9, 11, 0], [38, 30, 9, 11, -25], [62, 32, 9, 11, 25], [42, 46, 9, 10, -35], [60, 46, 9, 10, 35]],
  gen: [[40, 40, 10, 14, -30], [60, 40, 10, 14, 30], [50, 30, 9, 15, 0], [50, 50, 8, 11, 0]],
};

/** The plant drawn in SVG from its species (no photo yet). */
export function plantSvg(p) {
  const k = kind(`${p.espece} ${p.latin}`);
  let g = '';
  if (k === 'san') {
    g = [-22, -10, 0, 11, 22]
      .map((r, i) => `<path transform="translate(${44 + i * 3} 66) rotate(${r})" d="M0 0C-7 -18 -5 -40 0 ${-50 + Math.abs(r) / 2}C5 -40 7 -18 0 0Z" fill="var(--lf)" stroke="#d9c24a" stroke-width="1.4"/>`)
      .join('');
  } else {
    g += k === 'fic' ? '<path d="M50 66V22" stroke="#6b4a2b" stroke-width="2.5"/>' : '<path d="M50 66C48 54 40 46 36 38M50 66C52 52 60 44 64 32M50 66V22" stroke="var(--lf)" stroke-width="2" fill="none"/>';
    g += LEAVES[k]
      .map(([x, y, rx, ry, r]) =>
        `<g transform="translate(${x} ${y}) rotate(${r})"><ellipse rx="${rx}" ry="${ry}" fill="var(--lf)"/><ellipse rx="${rx}" ry="${ry}" fill="#fff" opacity=".14" transform="translate(${-rx * 0.3} ${-ry * 0.3}) scale(.55)"/>${k === 'cal' ? `<path d="M0 ${-ry * 0.8}V${ry * 0.8}" stroke="#bfe3c9" stroke-width="1.2"/>` : ''}${k === 'mon' ? `<path d="M${rx * 0.2} 0H${rx}" stroke="var(--soft)" stroke-width="2"/>` : ''}</g>`,
      )
      .join('');
  }
  return `<svg viewBox="0 0 100 100" aria-hidden="true"><rect width="100" height="100" fill="var(--soft)"/>${g}<path d="M29 66H71L66 94H34Z" fill="var(--pot)"/><path d="M50 66H71L66 94H50Z" fill="#000" opacity=".12"/><rect x="26" y="62" width="48" height="8" rx="2" fill="#d9774c"/></svg>`;
}
