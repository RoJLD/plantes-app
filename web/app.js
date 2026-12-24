// Plantes' page: the prototype's screens (the round of the day, the collection, a plant's card, a new plant) on the
// user API, with the account; the round works offline (web/api.js queues its events, the shared core applies them).
import { applyCheck, isDue, plantMl, seasonalInterval, waterLeft } from '/core/care.js';
import { todayIn } from '/core/days.js';
import { STAGE_LABEL, STAGES, outgrown } from '/core/growth.js';
import { ApiError, createApi } from './api.js';
import { aiFailure, chatHtml, chatWindow, diagnosisHtml, identifyFailure, identifyHtml, newPlantFromIdentification } from './logic.js';

// The chats with Claude, by plant (SPEC §6.2): kept in this page's memory only, gone when it closes.
const CHAT = {};

async function sendChat(id) {
  const q = $('chat-q') && $('chat-q').value.trim();
  if (!q) return toast('Écris ta question');
  const turns = [...(CHAT[id] || []), { role: 'user', content: q.slice(0, 2000) }];
  CHAT[id] = turns;
  $('chat-q').value = '';
  if ($('chat')) $('chat').innerHTML = chatHtml(turns, true);
  try {
    const { reply } = await api.chat(id, chatWindow(turns));
    CHAT[id] = [...turns, { role: 'assistant', content: reply || '…' }];
  } catch (e) {
    // the question goes back to the field, to send again
    CHAT[id] = turns.slice(0, -1);
    if (S.open === id && $('chat-q')) $('chat-q').value = q;
    toast(aiFailure(e, 'Le chat'));
  }
  // the card drawn again: the conversation, and « Effacer la conversation » once it has turns
  if (S.open === id && get(id)) fiche(get(id), { keepScroll: true });
}
import { LUM, MATERIALS, SEASONS, checkToast, readingLine, repotView, householdHtml, invitationToken, joinHtml, collectionView, comparePair, esc, eventLine, fmtDay, gaugeView, intervalNote, photoAspect, photoCaption, photoSrc, plantSvg, reminderHtml, roundView, rooms, scannedPlantId, seasonLine, summary, whenLabel, zoneView } from './logic.js';
import { deviceLabel, passkeysAvailable, registerPasskey, signInWithPasskey } from './passkey.js';
import { cameraAvailable, captureFrame, resizeFile, startCamera } from './photos.js';
import { bluetoothAvailable, readSensor } from './sensor.js';
import { createStock } from './stock.js';
import { currentSubscription, permission, pushSupported, subscribe, unsubscribe } from './push.js';
import { createHealth } from './health.js';
import { santeTag } from './health-view.js';

const api = createApi({ care: { applyCheck, isDue, plantMl, seasonalInterval, waterLeft }, today: (tz) => todayIn(tz) });
const $ = (id) => document.getElementById(id);
const dlg = $('dlg');
const dc = $('dc');

const S = { plants: [], settings: { timeZone: 'Europe/Paris' }, me: null, offline: false, pending: 0, room: sessionStorage.getItem('plantes:room') || '', open: null };
const get = (id) => S.plants.find((p) => p.id === id);
const today = () => todayIn(S.settings.timeZone || 'Europe/Paris');

// --- feedback ---

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('on');
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove('on'), 3200);
}

const failure = (e) => (e instanceof ApiError && e.status === 0 ? 'Hors ligne : réessaie quand la connexion revient' : e && e.message ? `Refusé : ${e.message}` : 'Une erreur est survenue');

function banner() {
  const b = $('banner');
  const parts = [];
  if (S.offline) parts.push('Hors ligne : la tournée reste notée sur cet appareil.');
  if (S.pending) parts.push(`${S.pending} action${S.pending > 1 ? 's' : ''} en attente d’envoi.`);
  b.hidden = !parts.length;
  b.textContent = parts.join(' ');
}

function take(v) {
  S.plants = v.plants;
  S.settings = v.settings || S.settings;
  S.me = v.me || S.me;
  S.offline = v.offline;
  S.pending = v.pending;
}

// --- screens ---

// The plant's latest photo over its drawing; a photo that does not load (offline) is removed, the drawing stays.
const art = (p) => {
  const src = photoSrc(p);
  return `<span class="art">${plantSvg(p)}${src ? `<img src="${esc(src)}" alt="" loading="lazy">` : ''}</span>`;
};
document.addEventListener('error', (e) => {
  if (e.target instanceof HTMLImageElement && e.target.closest('.art')) e.target.remove();
}, true);
const gauge = (p) => {
  const g = gaugeView(p.eau);
  return `<div class="gauge${g.low ? ' low' : ''}" title="${esc(g.text)}"><i style="width:${g.pct}%"></i></div><div class="meta">${esc(g.text)}</div>`;
};
const checkButtons = (p) =>
  `<div class="acts"><button data-a="dry" data-id="${esc(p.id)}">Trop sec<small>arrosée</small></button><button data-a="ok" data-id="${esc(p.id)}">À point<small>arrosée</small></button><button data-a="wet" data-id="${esc(p.id)}">Humide<small>pas arrosée</small></button></div>`;

function render() {
  $('v-signin').hidden = true;
  $('v-main').hidden = false;
  $('sum').textContent = summary(S.plants);
  const { due, next } = roundView(S.plants);
  $('round').innerHTML = due.length
    ? due
        .map(
          (p) => `<article class="rc">${art(p)}<div><h3>${esc(p.nom)}</h3><div class="meta">${esc(p.piece || '—')} · ≈ ${p.ml} ml si sec</div>${gauge(p)}</div>
  ${checkButtons(p)}
  <div class="wt"><label for="w-${esc(p.id)}">Pesée</label><input id="w-${esc(p.id)}" type="number" inputmode="numeric" placeholder="g"><button data-a="weigh" data-id="${esc(p.id)}">OK</button></div></article>`,
        )
        .join('')
    : `<div class="empty">Rien à vérifier aujourd’hui.${next ? ` Prochaine vérification : <b>${esc(next.nom)}</b>, ${esc(fmtDay(next.nextCheck))}` : ''}</div>`;
  const list = rooms(S.plants);
  if (S.room && !list.includes(S.room)) S.room = '';
  $('room').innerHTML = '<option value="">Toutes</option>' + list.map((r) => `<option${r === S.room ? ' selected' : ''}>${esc(r)}</option>`).join('');
  const day = today();
  $('grid').innerHTML =
    collectionView(S.plants, S.room)
      .map(
        (p) =>
          `<button class="tile" data-a="open" data-id="${esc(p.id)}">${art(p)}<h3>${esc(p.nom)}</h3><span class="meta">${esc(p.espece || 'Espèce inconnue')} · ${esc(p.piece || '—')}, ${esc(LUM[p.lumiere] || '')}${p.rempoter && p.rempoter.level === 'rempoter' ? ' · à rempoter' : ''}${santeTag(p) ? ` · <b class="sick">${esc(santeTag(p))}</b>` : ''}</span>${gauge(p)}<b class="when${p.due ? ' due' : ''}">${esc(whenLabel(p.nextCheck, day))}</b></button>`,
      )
      .join('') || '<p class="meta">Ajoute ta première plante.</p>';
  const samples = S.plants.filter((p) => p.sample).length;
  $('samples').innerHTML = samples ? `${samples === 1 ? 'Cette plante est un exemple' : `Ces ${samples} plantes sont des exemples`}. <button data-a="clear">Effacer les exemples</button>` : '';
  banner();
  if (S.open && dlg.open && get(S.open) && !PH.cam) fiche(get(S.open), { keepScroll: true });
}

function show() {
  if (!dlg.open) dlg.showModal();
}

function close() {
  S.open = null;
  if (dlg.open) dlg.close();
}

// --- the health record (SPEC §5.12): the card's « Santé » and its screen are web/health.js ---

const health = createHealth({ api, $, show, toast, failure, today, opened: () => { S.open = null; }, reload: async () => { take(await api.load()); render(); } });

// --- a plant's card ---

async function fiche(p, { keepScroll = false, scanned = false } = {}) {
  S.open = p.id;
  const top = dlg.querySelector('.panel').scrollTop;
  const day = today();
  const cal = p.poidsSec && p.poidsPlein > p.poidsSec;
  dc.innerHTML = `<div class="fh">${art(p)}<div><h2 id="dt">${esc(p.nom)}</h2><div class="meta">${esc(p.espece || '')}${p.latin ? ` · <i>${esc(p.latin)}</i>` : ''}</div><div class="meta">${esc(whenLabel(p.nextCheck, day))} · ${esc(fmtDay(p.nextCheck))}</div>${S.settings.members > 1 && p.lastCheckBy && p.lastCheck ? `<div class="meta">Dernière vérification : ${esc(p.lastCheckBy)}, ${esc(fmtDay(p.lastCheck))}</div>` : ''}</div></div>
 ${scanned ? '<div class="scan"><b>Étiquette scannée.</b> Comment est la terre ?</div>' : ''}
 <div style="margin-top:12px">${checkButtons(p)}</div>
 <div class="sec"><h3>Arrosage</h3><p style="margin:0">≈ <b>${p.ml} ml</b> quand la terre est sèche, vérification tous les <b>${p.intervalSaison ?? p.interval} jours</b>${esc(intervalNote(p, S.settings.saison))} (ajusté par tes retours). ${esc(gaugeView(p.eau).text)}.${p.pot.drain ? '' : ' <b>Pot sans trou :</b> verse la quantité, sans aller jusqu’à l’écoulement.'}</p></div>
 ${growthSection(p)}
 <div class="sec"><h3>Pesée du pot</h3><p class="meta" style="margin:0 0 8px">Pèse une fois juste avant d’arroser une terre bien sèche, puis juste après l’arrosage. Ensuite, chaque pesée donne l’eau restante.</p>
  <div class="fm"><label>Pot sec (g)<input id="f-sec" type="number" inputmode="numeric" value="${esc(p.poidsSec ?? '')}"></label><label>Après arrosage (g)<input id="f-plein" type="number" inputmode="numeric" value="${esc(p.poidsPlein ?? '')}"></label><label>Nouvelle pesée (g)<input id="fw-${esc(p.id)}" type="number" inputmode="numeric"></label><label>&nbsp;<button class="btn ghost" data-a="weigh" data-id="${esc(p.id)}">Noter la pesée</button></label></div>
  ${cal && p.lastWeighing ? `<p class="meta">Dernière pesée : ${esc(p.lastWeighing.poids)} g, le ${esc(fmtDay(p.lastWeighing.date))}.</p>` : ''}</div>
 <div class="sec"><h3>Capteur Bluetooth</h3><p class="meta" style="margin:0 0 8px">Un capteur de sol (type « Flower care ») planté dans le pot : sa mesure d’humidité donne l’eau restante à la place de l’estimation.</p>
  ${p.lastReading ? `<p style="margin:0 0 8px">Dernière mesure : ${esc(readingLine(p.lastReading))}.</p>` : ''}
  ${bluetoothAvailable() ? `<div class="row" style="margin-top:0"><button class="btn ghost" data-a="sensor" data-id="${esc(p.id)}">Lire le capteur</button></div>` : '<p class="meta" style="margin:0">La lecture Bluetooth demande Chrome (Android ou PC) sur l’adresse https de Plantes ; Safari sur iPhone ne l’a pas.</p>'}</div>
 <div class="sec"><h3>Fiche</h3><div class="fm">
  <label>Petit nom<input id="f-nom" value="${esc(p.nom)}" maxlength="60"></label><label>Espèce<input id="f-esp" value="${esc(p.espece)}" maxlength="100"></label>
  <label>Pièce<input id="f-piece" value="${esc(p.piece)}" list="rooms" maxlength="60"></label><label>Lumière<select id="f-lum">${Object.keys(LUM).map((k) => `<option value="${k}"${k === p.lumiere ? ' selected' : ''}>${LUM[k]}</option>`).join('')}</select></label>
  <label>Diamètre du pot (cm)<input id="f-d" type="number" min="5" max="80" value="${esc(p.pot.d)}"></label><label>Matière<select id="f-mat">${MATERIALS.map((m) => `<option${m === p.pot.mat ? ' selected' : ''}>${m}</option>`).join('')}</select></label>
  <label>Intervalle appris (j, hors saison)<input id="f-int" type="number" min="1" max="60" value="${esc(p.interval)}"></label><label class="ck"><input type="checkbox" id="f-dr"${p.pot.drain ? ' checked' : ''}> Trou de drainage</label>
  <label>Stade<select id="f-stade">${stageOptions(p.stade)}</select></label><label>Taille (cm)<input id="f-haut" type="number" min="1" max="500" inputmode="numeric" value="${esc(p.hauteur ?? '')}" placeholder="hauteur ou envergure"></label>
  <label>Dernier rempotage<input id="f-rep" type="date" value="${esc(p.rempotage ?? '')}"></label></div>
  <p class="meta">La taille : la hauteur de la touffe ou son envergure, sans les tiges qui retombent. Le stade règle l’arrosage (une bouture moins d’eau, plus souvent) ; la taille et le dernier rempotage disent quand changer de pot.</p>
  <div id="zone"></div>
  <datalist id="rooms">${rooms(S.plants).map((r) => `<option value="${esc(r)}">`).join('')}</datalist>
  ${p.conseil ? `<p>${esc(p.conseil)}</p>` : ''}${p.toxique === true ? '<p class="meta">Toxique pour les chats et les chiens.</p>' : p.toxique === false ? '<p class="meta">Non toxique pour les chats et les chiens.</p>' : ''}
  <div class="row"><button class="btn" data-a="saveF" data-id="${esc(p.id)}">Enregistrer la fiche</button></div></div>
 <div class="sec"><h3>Étiquette du pot</h3><div class="qr"><img class="tag" src="/api/plants/${encodeURIComponent(p.id)}/label.svg" alt="QR code de ${esc(p.nom)}" width="160">
  <div><p class="meta" style="margin:0 0 8px;max-width:300px">Imprime cette étiquette et colle-la sur le pot. Scannée avec l’appareil photo, elle ouvre cette fiche, prête à noter la tournée.</p>
  <div class="row"><a class="btn ghost" href="/labels.html" target="_blank" rel="noopener" style="display:inline-flex;align-items:center;text-decoration:none">Planche à imprimer</a>${nfcAvailable() ? `<button class="btn ghost" data-a="nfc" data-id="${esc(p.id)}">Écrire un tag NFC</button>` : ''}</div></div></div></div>
 <div class="sec"><h3>Photos de suivi</h3><p class="meta" style="margin:0">Une photo de temps en temps, cadrée comme la précédente, montre comment la plante pousse.</p>
  <div class="row">${cameraAvailable() ? `<button class="btn" data-a="cam" data-id="${esc(p.id)}">Prendre une photo</button>` : ''}<label class="btn ghost file">Choisir une image<input class="vh" type="file" accept="image/*" data-f="photo" data-id="${esc(p.id)}"></label></div>
  <div id="pend"></div><div id="ph" class="phs"><p class="meta">Chargement…</p></div><div id="diag" aria-live="polite"></div><div id="cmp"></div></div>
 ${health.section()}
 <div class="sec"><h3>Demander à Claude</h3><div id="chat" aria-live="polite">${chatHtml(CHAT[p.id] || [], false)}</div>
  <div class="row"><textarea id="chat-q" class="f" rows="2" maxlength="2000" placeholder="Ses feuilles jaunissent, que faire ?" aria-label="Ta question sur ${esc(p.nom)}" style="flex:1;padding:8px 10px;min-height:60px"></textarea></div>
  <div class="row"><button class="btn" data-a="chatSend" data-id="${esc(p.id)}">Envoyer</button>${(CHAT[p.id] || []).length ? `<button class="btn ghost" data-a="chatClear" data-id="${esc(p.id)}">Effacer la conversation</button>` : ''}</div></div>
 <div class="sec"><h3>Historique</h3><ul class="log" id="log"><li class="meta">Chargement…</li></ul>
  <div class="row"><button class="btn ghost danger" data-a="del" data-id="${esc(p.id)}">Supprimer cette plante</button></div></div>`;
  show();
  if (keepScroll) dlg.querySelector('.panel').scrollTop = top;
  drawPending(p.id);
  loadPhotos(p.id);
  loadZone(p);
  health.load(p.id);
  try {
    const events = await api.events(p.id);
    if (S.open !== p.id) return;
    // in a shared household, each line says who noted it (who did the round)
    const who = (e) => (S.settings.members > 1 && e.userName ? ` · ${e.userName}` : '');
    $('log').innerHTML = events.slice(0, 10).map((e) => `<li><b>${esc(fmtDay(e.date))}</b><span>${esc(eventLine(e) + who(e))}</span></li>`).join('') || '<li class="meta">Rien encore.</li>';
  } catch (e) {
    if ($('log')) $('log').innerHTML = `<li class="meta">${esc(e instanceof ApiError && e.status === 0 ? 'Historique indisponible hors ligne.' : failure(e))}</li>`;
  }
}

// --- growth and repotting (SPEC §3.8) ---

const stageOptions = (stade = 'adulte') => STAGES.map((s) => `<option value="${s}"${s === (stade || 'adulte') ? ' selected' : ''}>${STAGE_LABEL[s]}</option>`).join('');

/** The card's « Croissance et pot »: the repotting advice, if any, and « Rempotée aujourd’hui » with the new pot. */
function growthSection(p) {
  const v = repotView(p.rempoter);
  const next = p.rempoter && p.rempoter.pot ? p.rempoter.pot.min : p.pot.d + 2;
  const head = v
    ? `<div class="scan"><b>${esc(v.title)}</b>${v.lines.map((l) => `<br>${esc(l)}`).join('')}${v.advice ? `<br>${esc(v.advice)}` : ''}</div>`
    : `<p class="meta" style="margin:0 0 8px">${esc(!p.hauteur ? 'Note sa taille et son dernier rempotage dans la fiche : Plantes te dira quand lui donner un pot plus grand.'
      : outgrown(p) ? `${p.hauteur} cm dans un pot de ${p.pot.d} cm : encore à l’étroit, elle aura le pot suivant dans un an (un pot de plus à la fois).`
        : `${p.hauteur} cm dans un pot de ${p.pot.d} cm : elle a de la place.`)}</p>`;
  const after = p.apresRempotage ? `<p class="meta" style="margin:0 0 8px">${esc(p.apresRempotage)}</p>` : '';
  return `<div class="sec"><h3>Croissance et pot</h3>${after}${head}
  <div class="fm"><label>Nouveau pot (cm)<input id="f-newd" type="number" min="5" max="80" inputmode="numeric" value="${esc(Math.min(80, next))}"></label><label>&nbsp;<button class="btn ghost" data-a="repot" data-id="${esc(p.id)}">Rempotée aujourd’hui</button></label></div></div>`;
}

async function repot(id) {
  const p = get(id);
  const d = Number($('f-newd') && $('f-newd').value);
  if (!(d >= 5 && d <= 80)) return toast('Diamètre du nouveau pot : 5 à 80 cm');
  try {
    await api.patchPlant(id, { pot: { ...p.pot, d }, rempotage: today() });
    take(await api.load());
    render();
    const after = get(id);
    toast(`Rempotage noté : arrosée avec ${plantMl({ pot: { d }, stade: p.stade })} ml, prochaine vérification dans ${after ? after.intervalSaison ?? after.interval : '…'} jours`);
  } catch (e) {
    toast(failure(e));
  }
}

// --- follow-up photos: the history, the before/after slider, the camera (SPEC §2 #6) ---

// The open card's photos (newest first), the pair compared, a capture waiting for the network, the live camera.
const PH = { plantId: null, list: [], before: null, after: null, pending: null, cam: null };

/** The card's « Zone Maison », when Plantes reads Maison's zones (SPEC §5.9); nothing offline or without the link. */
async function loadZone(p) {
  let v;
  try {
    v = zoneView(p, await api.maisonZones());
  } catch {
    return;
  }
  if (S.open !== p.id || !$('zone') || !v) return;
  $('zone').innerHTML = `<div class="fm"><label>Zone Maison<select id="f-zone">${v.options.map((o) => `<option value="${esc(o.value)}"${o.selected ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select></label></div><p class="meta">${esc(v.line)}</p>`;
  // a linked plant's light is the zone's: Maison's estimate replaces the one typed by hand
  if (v.linked && $('f-lum')) $('f-lum').disabled = true;
}

async function loadPhotos(id) {
  try {
    const list = await api.photos(id);
    if (S.open !== id || !$('ph')) return;
    if (PH.plantId !== id) PH.before = PH.after = null;
    PH.plantId = id;
    PH.list = list;
    drawPhotos();
  } catch (e) {
    if ($('ph')) $('ph').innerHTML = `<p class="meta">${esc(e instanceof ApiError && e.status === 0 ? 'Photos indisponibles hors ligne.' : failure(e))}</p>`;
  }
}

function slide(v) {
  const box = dc.querySelector('.cmp');
  if (box) box.style.setProperty('--cut', `${v}%`);
}

/** The capture waiting for the network, on its plant's card (shown even when the photos cannot load). */
function drawPending(id) {
  if (!$('pend')) return;
  $('pend').innerHTML =
    PH.pending && PH.pending.plantId === id
      ? '<div class="scan">Une photo prise hors ligne attend d’être envoyée.<div class="row"><button class="btn" data-a="resend">Envoyer maintenant</button><button class="btn ghost" data-a="drop">Abandonner</button></div></div>'
      : '';
}

function drawPhotos() {
  const list = PH.list;
  const oldest = list[list.length - 1];
  drawPending(PH.plantId);
  $('ph').innerHTML = list.length
    ? list
        .map(
          (ph) =>
            `<figure><img src="${esc(ph.url)}" alt="Photo du ${esc(fmtDay(ph.date))}" loading="lazy"><figcaption><span>${esc(photoCaption(ph, oldest))}</span><button class="mini" data-a="diag" data-ph="${esc(ph.id)}" aria-label="Diagnostic de la photo du ${esc(fmtDay(ph.date))}" title="Diagnostic">Diag.</button><button class="mini" data-a="delPh" data-ph="${esc(ph.id)}" aria-label="Supprimer la photo du ${esc(fmtDay(ph.date))}">×</button></figcaption></figure>`,
        )
        .join('')
    : '<p class="meta">Pas encore de photo.</p>';
  const pair = comparePair(list, PH.before, PH.after);
  if (!pair) {
    $('cmp').innerHTML = '';
    return;
  }
  PH.before = pair.before.id;
  PH.after = pair.after.id;
  const opts = (sel) => list.map((ph) => `<option value="${esc(ph.id)}"${ph.id === sel ? ' selected' : ''}>${esc(photoCaption(ph, oldest))}</option>`).join('');
  $('cmp').innerHTML = `<h3 class="cmp-t">Avant / après</h3>
  <div class="cmp" style="aspect-ratio:${pair.after.width}/${pair.after.height};max-width:calc(70vh * ${pair.after.width / pair.after.height})"><img src="${esc(pair.before.url)}" alt="Avant : ${esc(fmtDay(pair.before.date))}"><img class="aft" src="${esc(pair.after.url)}" alt="Après : ${esc(fmtDay(pair.after.date))}"><span class="cut"></span><span class="lb l">Avant</span><span class="lb r">Après</span></div>
  <input class="slider" type="range" id="cmp-r" min="0" max="100" value="50" aria-label="Glisser entre avant et après">
  <div class="fm"><label>Avant<select id="cmp-b">${opts(pair.before.id)}</select></label><label>Après<select id="cmp-a">${opts(pair.after.id)}</select></label></div>`;
  slide(50);
}

function stopCamera() {
  const cam = PH.cam;
  PH.cam = null;
  if (!cam) return;
  if (cam.stop) cam.stop();
  if (cam.url) URL.revokeObjectURL(cam.url);
}

async function camera(id) {
  const p = get(id);
  if (!p) return;
  const prev = PH.plantId === id ? PH.list[0] : null;
  const aspect = photoAspect(prev);
  dc.innerHTML = `<h2 id="dt" style="padding-right:48px">Photo de ${esc(p.nom)}</h2>
 <p class="meta">${prev ? 'Aligne la plante sur la photo précédente, en transparence : même distance, même angle.' : 'Première photo : cadre la plante entière, pot compris.'}</p>
 <div class="cam" style="aspect-ratio:${aspect};max-width:calc(70vh * ${aspect})"><video playsinline muted autoplay></video>${prev ? `<img class="ghost" src="${esc(prev.url)}" alt="">` : ''}<img class="shot" alt="La photo prise" hidden></div>
 ${prev ? '<label class="meta op">Transparence de la photo précédente <input type="range" id="cam-o" min="0" max="80" value="40"></label>' : ''}
 <div class="row" id="cam-acts"></div>`;
  camButtons(id, false);
  show();
  const cam = { plantId: id, aspect, stop: null, blob: null, url: null };
  PH.cam = cam;
  try {
    const stop = await startCamera(dc.querySelector('video'));
    if (PH.cam !== cam) return stop(); // closed while the camera started
    cam.stop = stop;
  } catch {
    stopCamera();
    toast('Caméra indisponible : choisis une image à la place');
    fiche(p);
  }
}

function camButtons(id, taken) {
  $('cam-acts').innerHTML = taken
    ? `<button class="btn" data-a="keep" data-id="${esc(id)}">Garder cette photo</button><button class="btn ghost" data-a="retake">Reprendre</button>`
    : `<button class="btn" data-a="snap" data-id="${esc(id)}">Prendre la photo</button><button class="btn ghost" data-a="camBack" data-id="${esc(id)}">Annuler</button>`;
}

async function snap(id) {
  const cam = PH.cam;
  const video = dc.querySelector('.cam video');
  if (!cam || !video || !video.videoWidth) return toast('La caméra démarre…');
  try {
    cam.blob = await captureFrame(video, cam.aspect);
  } catch {
    return toast('Capture impossible, réessaie');
  }
  cam.url = URL.createObjectURL(cam.blob);
  const shot = dc.querySelector('.shot');
  shot.src = cam.url;
  shot.hidden = false;
  camButtons(id, true);
}

function retake() {
  const cam = PH.cam;
  if (!cam) return;
  if (cam.url) URL.revokeObjectURL(cam.url);
  cam.url = cam.blob = null;
  dc.querySelector('.shot').hidden = true;
  camButtons(cam.plantId, false);
}

/** Sends a resized photo; offline, it waits in memory with « Envoyer maintenant » (SPEC §5.3). */
async function sendPhoto(id, blob) {
  toast('Envoi de la photo…');
  try {
    await api.uploadPhoto(id, blob);
    if (PH.pending && PH.pending.plantId === id) PH.pending = null;
    PH.after = null;
    take(await api.load());
    render();
    toast('Photo ajoutée');
  } catch (e) {
    if (e instanceof ApiError && e.status === 0) {
      PH.pending = { plantId: id, blob };
      toast('Hors ligne : la photo attend ici, envoie-la au retour du réseau (sans fermer l’app)');
    } else toast(failure(e));
  }
  if (get(id)) fiche(get(id), { keepScroll: dlg.open });
}

/** A follow-up photo read by Claude for pests, rot or sunburn (SPEC §6.1): the answer under the photos. */
async function diagnosePhoto(photoId) {
  const id = S.open;
  if ($('diag')) $('diag').innerHTML = '<p class="meta">Diagnostic en cours…</p>';
  try {
    const d = await api.diagnose(photoId);
    if (S.open !== id || !$('diag')) return;
    // a problem the health record knows can open its episode (SPEC §5.12)
    const html = () => diagnosisHtml(d) + health.diagnosisButtons(d, photoId);
    $('diag').innerHTML = html();
    // the summary is now a note of the history
    fiche(get(id), { keepScroll: true }).then(() => { if ($('diag')) $('diag').innerHTML = html(); });
  } catch (e) {
    if ($('diag')) $('diag').innerHTML = `<p class="meta">${esc(aiFailure(e, 'Le diagnostic'))}</p>`;
  }
}

async function deletePhoto(b) {
  if (!b.dataset.c) {
    b.dataset.c = '1';
    b.textContent = 'Supprimer ?';
    return;
  }
  try {
    await api.deletePhoto(b.dataset.ph);
    PH.before = PH.after = null;
    take(await api.load());
    render();
    toast('Photo supprimée');
  } catch (e) {
    toast(failure(e));
  }
}

// --- a Bluetooth soil sensor (SPEC §3.7): read on the phone, sent at once (it needs the network) ---

async function readPlantSensor(id) {
  let reading;
  try {
    toast('Choisis le capteur de la plante…');
    reading = await readSensor();
  } catch (e) {
    return toast(e && e.name === 'NotFoundError' ? 'Aucun capteur choisi' : 'Capteur injoignable : approche le téléphone et réessaie');
  }
  try {
    await api.addReading(id, reading);
    take(await api.load());
    render();
    const g = gaugeView(get(id).eau);
    toast(`Humidité ${reading.humidite} % : eau restante ≈ ${g.pct} %${g.low ? ', à arroser' : ''}`);
  } catch (e) {
    toast(failure(e));
  }
}

// --- the pot label's NFC tag (Android Chrome's Web NFC; the button shows only where it exists) ---

const nfcAvailable = () => 'NDEFReader' in window;

async function writeNfc(id) {
  try {
    const { url } = await api.label(id);
    const writer = new window.NDEFReader();
    toast('Approche le tag NFC du téléphone…');
    await writer.write({ records: [{ recordType: 'url', data: url }] });
    toast('Tag écrit : il ouvre cette fiche');
  } catch (e) {
    toast(e instanceof ApiError ? failure(e) : 'Écriture du tag annulée');
  }
}

// --- a new plant: a photo identified by Claude on the server (SPEC §6), or by hand ---

// The photo chosen (resized), the identification's answer, the candidate picked, whether Claude is on here.
const ADD = { blob: null, url: null, res: null, pick: 0, busy: false, msg: '', ai: null };

function newPlant() {
  S.open = null;
  if (ADD.url) URL.revokeObjectURL(ADD.url);
  Object.assign(ADD, { blob: null, url: null, res: null, pick: 0, busy: false, msg: '' });
  dc.innerHTML = `<h2 id="dt" style="padding-right:48px">Nouvelle plante</h2>
 <div id="a-id"></div>
 <div class="sec"><div class="fm">
  <label>Petit nom<input id="a-nom" placeholder="Gérard" maxlength="60"></label><label>Espèce<input id="a-esp" placeholder="Monstera" maxlength="100"></label>
  <label>Pièce<input id="a-piece" list="rooms2" maxlength="60"></label><label>Lumière<select id="a-lum">${Object.keys(LUM).map((k) => `<option value="${k}"${k === 'moyenne' ? ' selected' : ''}>${LUM[k]}</option>`).join('')}</select></label>
  <label>Diamètre du pot (cm)<input id="a-d" type="number" min="5" max="80" value="14"></label><label>Matière<select id="a-mat">${MATERIALS.map((m) => `<option>${m}</option>`).join('')}</select></label>
  <label class="ck"><input type="checkbox" id="a-dr" checked> Trou de drainage</label>
  <label>Stade<select id="a-stade">${stageOptions()}</select></label><label>Taille (cm)<input id="a-haut" type="number" min="1" max="500" inputmode="numeric" placeholder="hauteur ou envergure"></label></div>
  <datalist id="rooms2">${rooms(S.plants).map((r) => `<option value="${esc(r)}">`).join('')}</datalist>
  <p class="meta">La première vérification est pour aujourd’hui ; l’intervalle s’ajuste ensuite à tes retours.</p>
  <p class="meta" id="a-conseil"></p>
  <div class="row"><button class="btn" data-a="saveN">Ajouter à ma collection</button></div></div>`;
  show();
  drawIdentify();
  api.ai().then((a) => {
    ADD.ai = a;
    drawIdentify();
  }, () => {});
}

/** The add screen's photo and identification: the photo, « Identifier la plante », the candidates to pick. */
function drawIdentify() {
  if (!$('a-id')) return;
  $('a-id').innerHTML = identifyHtml(ADD, ADD.ai);
}

async function identifyPlant() {
  if (!ADD.blob || ADD.busy) return;
  ADD.busy = true;
  ADD.msg = '';
  drawIdentify();
  try {
    ADD.res = await api.identify(ADD.blob);
    ADD.pick = 0;
    if (!ADD.res.candidats.length) ADD.msg = 'Aucune plante reconnue : essaie une photo plus nette, feuilles bien visibles.';
    else applyCandidate();
  } catch (e) {
    ADD.msg = identifyFailure(e);
  }
  ADD.busy = false;
  drawIdentify();
}

/** The picked candidate fills the species, and the identification the light and the advice. */
function applyCandidate() {
  const c = ADD.res && ADD.res.candidats[ADD.pick];
  if (!c || !$('a-esp')) return;
  $('a-esp').value = c.espece;
  if (ADD.res.lumiere) $('a-lum').value = ADD.res.lumiere;
  $('a-conseil').textContent = ADD.res.conseil || '';
}

// --- the stock and the shopping list (SPEC §5.10): its screen is web/stock.js ---

const stock = createStock({ api, $, show, toast, failure, opened: () => { S.open = null; } });

// --- the account ---

async function account() {
  S.open = null;
  const me = S.me || {};
  const local = me.mode === 'local';
  const keys = (me.passkeys || []).map((k) => `<li><b>${esc(k.deviceLabel || 'Appareil')}</b><span>créée le ${esc(String(k.createdAt || '').slice(0, 10))}</span></li>`).join('');
  dc.innerHTML = `<h2 id="dt" style="padding-right:48px">Compte</h2>
 <p>${local ? 'Mode local : un seul utilisateur sur ce PC, sans connexion.' : `Connecté : <b>${esc(me.user?.displayName || '')}</b>`}</p>
 <div class="sec"><h3>Foyer</h3><div class="fm"><label>Nom<input id="s-name" value="${esc(S.settings.householdName || '')}" maxlength="60"></label><label>Fuseau horaire<input id="s-tz" value="${esc(S.settings.timeZone || 'Europe/Paris')}"></label>
  <label>Saisons<select id="s-seasons">${Object.keys(SEASONS).map((k) => `<option value="${k}"${k === (S.settings.seasons || 'auto') ? ' selected' : ''}>${SEASONS[k]}</option>`).join('')}</select></label></div>
  <p class="meta">${esc(seasonLine(S.settings.saison))}</p>
  ${S.settings.role === 'member' ? '<p class="meta">Le nom, le fuseau et les saisons du foyer sont réglés par ses propriétaires.</p>' : '<div class="row"><button class="btn ghost" data-a="saveS">Enregistrer</button></div>'}</div>
 <div id="foyer"></div>
 <div id="rappel"></div>
 ${local ? '' : `<div class="sec"><h3>Passkeys</h3><ul class="log">${keys}</ul><div class="row"><button class="btn ghost" data-a="addKey">Ajouter une passkey sur cet appareil</button></div></div>`}
 <div class="sec"><h3>Mes données</h3><div class="row"><a class="btn ghost" href="/api/account/export" download style="display:inline-flex;align-items:center;text-decoration:none">Exporter (JSON)</a>
  ${local ? '' : '<button class="btn ghost" data-a="logout">Se déconnecter</button><button class="btn ghost danger" data-a="delAccount">Supprimer mon compte</button>'}</div></div>`;
  show();
  if (S.settings.role === 'member') for (const id of ['s-name', 's-tz', 's-seasons']) $(id).disabled = true;
  loadReminder();
  loadHousehold();
}

// The shared household (SPEC §5.11): members and roles in « Compte », an invitation's link, joining from /i/<token>.
const HH = { data: null, link: null };
async function loadHousehold() {
  try {
    HH.data = await api.household();
  } catch {
    HH.data = null;
  }
  if ($('foyer')) $('foyer').innerHTML = householdHtml(HH.data, S.me && S.me.user && S.me.user.id, HH.link);
}

async function householdWrite(fn, done) {
  try {
    await fn();
    take(await api.load());
    render();
    await loadHousehold();
    if (done) toast(done);
  } catch (err) {
    toast(failure(err));
  }
}

const INVITE = 'plantes:invite';
/** An invitation's link opened: the question, once signed in (the token waits in the tab across the sign-in). */
async function offerJoin() {
  const token = sessionStorage.getItem(INVITE);
  if (!token) return;
  try {
    const inv = await api.invitation(token);
    S.open = null;
    dc.innerHTML = joinHtml(inv);
    show();
  } catch (e) {
    sessionStorage.removeItem(INVITE);
    toast(e instanceof ApiError && (e.status === 404 || e.status === 410) ? 'Invitation expirée ou déjà utilisée : demande un nouveau lien' : failure(e));
  }
}

// The daily reminder on this device (SPEC §5.6): the hour, the server's key, this account's devices, this device's subscription.
let reminder = null;
async function loadReminder() {
  try {
    const [p, sub] = await Promise.all([api.push(), currentSubscription().catch(() => null)]);
    // a subscription the server no longer has (forgotten after a 410) counts as none
    reminder = { time: S.settings.reminderTime || '08:00', publicKey: p.publicKey, supported: pushSupported(), permission: permission(), subscribed: Boolean(sub) && p.devices.length > 0, devices: p.devices };
  } catch {
    reminder = null;
  }
  if ($('rappel')) $('rappel').innerHTML = reminderHtml(reminder);
}

// --- actions ---

async function check(id, kind) {
  const event = kind === 'wet' ? { plantId: id, type: 'check_wet' } : { plantId: id, type: 'water', feedback: kind };
  try {
    const r = await api.record(event);
    take(api.current() ? { ...api.current(), offline: !r.sent } : S);
    render();
    toast(checkToast(kind, r.before, r.after) + (r.sent ? '' : ' (envoi au retour du réseau)'));
  } catch (e) {
    toast(failure(e));
  }
}

async function weigh(id, inDialog) {
  const p = get(id);
  const input = $((inDialog ? 'fw-' : 'w-') + id);
  const poids = Math.round(Number(input && input.value));
  try {
    if (inDialog) {
      const sec = Number($('f-sec').value) || null;
      const plein = Number($('f-plein').value) || null;
      if (sec !== p.poidsSec || plein !== p.poidsPlein) {
        await api.patchPlant(id, { poidsSec: sec, poidsPlein: plein });
        take(await api.load());
      }
    }
    if (!(poids > 0)) {
      if (inDialog) render();
      return toast(inDialog ? 'Pesées du pot enregistrées' : 'Indique le poids en grammes');
    }
    const r = await api.record({ plantId: id, type: 'weigh', poids });
    take({ ...api.current(), offline: !r.sent });
    render();
    const after = get(id);
    const g = gaugeView(after.eau);
    toast(after.eau.source === 'pesée' ? `Eau restante ≈ ${g.pct} %${g.low ? ' : à arroser' : ''}` : 'Pesée notée. Renseigne pot sec et après arrosage dans la fiche.');
  } catch (e) {
    toast(failure(e));
  }
}

async function saveCard(id) {
  const p = get(id);
  const v = (k) => $(k).value.trim();
  const patch = { nom: v('f-nom') || p.nom, espece: v('f-esp'), piece: v('f-piece'), lumiere: v('f-lum'), pot: { d: Number(v('f-d')) || p.pot.d, mat: v('f-mat'), drain: $('f-dr').checked } };
  const n = Number(v('f-int'));
  if (n !== p.interval) patch.interval = n;
  // the stage, the size and the last repotting (SPEC §3.8): an emptied size or date is unknown again
  if (v('f-stade') !== (p.stade || 'adulte')) patch.stade = v('f-stade');
  const h = v('f-haut') ? Math.round(Number(v('f-haut'))) : null;
  if (h !== (p.hauteur ?? null)) patch.hauteur = h;
  if ((v('f-rep') || null) !== (p.rempotage ?? null)) patch.rempotage = v('f-rep') || null;
  if ($('f-zone') && ($('f-zone').value || null) !== (p.zoneId ?? null)) patch.zoneId = $('f-zone').value || null;
  try {
    await api.patchPlant(id, patch);
    take(await api.load());
    render();
    toast('Fiche enregistrée');
  } catch (e) {
    toast(failure(e));
  }
}

async function saveNew() {
  const v = (k) => $(k).value.trim();
  try {
    // the identification's details go with the species picked; the photo becomes the plant's first follow-up photo
    const plant = { nom: v('a-nom'), espece: v('a-esp'), piece: v('a-piece'), lumiere: v('a-lum'), pot: { d: Number(v('a-d')) || 14, mat: v('a-mat'), drain: $('a-dr').checked }, stade: v('a-stade') };
    if (v('a-haut')) plant.hauteur = Math.round(Number(v('a-haut')));
    const p = await api.addPlant({ ...plant, ...newPlantFromIdentification(ADD.res, ADD.pick, plant.espece) });
    if (ADD.blob) await api.uploadPhoto(p.id, ADD.blob).catch(() => toast('La photo n’a pas pu être ajoutée à la fiche'));
    take(await api.load());
    render();
    fiche(get(p.id) || p);
    toast('Ajoutée. Première vérification aujourd’hui.');
  } catch (e) {
    toast(failure(e));
  }
}

async function run(fn, done) {
  try {
    await fn();
    take(await api.load());
    render();
    if (done) toast(done);
  } catch (e) {
    toast(failure(e));
  }
}

document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-a]');
  if (!b) return;
  const a = b.dataset.a;
  const id = b.dataset.id;
  if (a === 'dry' || a === 'ok' || a === 'wet') check(id, a);
  else if (a === 'weigh') weigh(id, Boolean(b.closest('#dlg')));
  else if (a === 'open' && get(id)) fiche(get(id));
  else if (a === 'close') close();
  else if (a === 'new') newPlant();
  else if (a === 'saveN') saveNew();
  else if (a === 'ident') identifyPlant();
  else if (a === 'pick') {
    ADD.pick = Number(b.dataset.i) || 0;
    applyCandidate();
    drawIdentify();
  }
  else if (a === 'saveF') saveCard(id);
  else if (a === 'repot') repot(id);
  else if (a === 'account') account();
  else if (a === 'stock') stock.open();
  else if (a === 'health') health.screen();
  else if (a.startsWith('hl')) health.action(a, id, b);
  else if (a === 'sensor') readPlantSensor(id);
  else if (a === 'hhInvite') {
    try {
      HH.link = (await api.invite()).url;
      await loadHousehold();
    } catch (err) {
      toast(failure(err));
    }
  } else if (a === 'hhShare') {
    try {
      if (navigator.share) await navigator.share({ title: 'Rejoins mon foyer Plantes', url: HH.link });
      else {
        await navigator.clipboard.writeText(HH.link);
        toast('Lien copié');
      }
    } catch {
      /* sharing cancelled */
    }
  } else if (a === 'hhRevoke') householdWrite(() => api.revokeInvite(b.dataset.i), 'Invitation annulée');
  else if (a === 'hhRole') householdWrite(() => api.setRole(b.dataset.u, b.dataset.r), 'Rôle changé');
  else if (a === 'hhRemove') {
    if (!b.dataset.c) {
      b.dataset.c = '1';
      b.textContent = 'Confirmer';
      return;
    }
    const self = S.me && S.me.user && b.dataset.u === S.me.user.id;
    householdWrite(() => api.removeMember(b.dataset.u), self ? 'Tu as quitté le foyer' : 'Membre retiré').then(() => {
      if (self) close();
    });
  } else if (a === 'hhJoin') {
    const token = sessionStorage.getItem(INVITE);
    sessionStorage.removeItem(INVITE);
    close();
    householdWrite(() => api.acceptInvitation(token), 'Bienvenue dans le foyer');
  } else if (a === 'hhLater') {
    sessionStorage.removeItem(INVITE);
    close();
  }
  else if (a.startsWith('stk')) stock.action(a, id, b);
  else if (a === 'nfc') writeNfc(id);
  else if (a === 'cam') camera(id);
  else if (a === 'snap') snap(id);
  else if (a === 'retake') retake();
  else if (a === 'keep' && PH.cam && PH.cam.blob) {
    const blob = PH.cam.blob;
    stopCamera();
    sendPhoto(id, blob);
  } else if (a === 'camBack') {
    stopCamera();
    if (get(id)) fiche(get(id));
  } else if (a === 'resend' && PH.pending) sendPhoto(PH.pending.plantId, PH.pending.blob);
  else if (a === 'drop') {
    PH.pending = null;
    drawPending(null);
  } else if (a === 'delPh') deletePhoto(b);
  else if (a === 'diag') diagnosePhoto(b.dataset.ph);
  else if (a === 'chatSend') sendChat(id);
  else if (a === 'chatClear') {
    delete CHAT[id];
    if (get(id)) fiche(get(id), { keepScroll: true });
  }
  else if (a === 'clear') run(() => api.clearSamples(), 'Exemples effacés');
  else if (a === 'del') {
    if (!b.dataset.c) {
      b.dataset.c = '1';
      b.textContent = 'Confirmer la suppression';
      return;
    }
    close();
    run(() => api.deletePlant(id), 'Plante supprimée');
  } else if (a === 'saveS') {
    // the account shows the season again: a new zone or setting may change it
    run(() => api.patchSettings({ householdName: $('s-name').value.trim(), timeZone: $('s-tz').value.trim(), seasons: $('s-seasons').value }), 'Réglages enregistrés').then(() => {
      if (dlg.open && $('s-seasons')) account();
    });
  } else if (a === 'pushOn') {
    try {
      await subscribe(api, reminder.publicKey, deviceLabel());
      await loadReminder();
      toast('Rappel activé sur cet appareil');
    } catch (err) {
      await loadReminder();
      toast(err instanceof ApiError ? failure(err) : permission() === 'denied' ? 'Notifications refusées' : 'Activation impossible sur cet appareil');
    }
  } else if (a === 'pushOff') {
    try {
      await unsubscribe(api);
      await loadReminder();
      toast('Rappel désactivé sur cet appareil');
    } catch (err) {
      toast(failure(err));
    }
  } else if (a === 'pushTest') {
    try {
      const r = await api.testPush();
      toast(r.sent ? `Essai envoyé à ${r.sent} appareil${r.sent > 1 ? 's' : ''}` : r.dropped ? 'Abonnement expiré : réactive le rappel' : 'Essai non envoyé : le service de notification n’a pas répondu');
      await loadReminder();
    } catch (err) {
      toast(failure(err));
    }
  } else if (a === 'addKey') {
    try {
      await registerPasskey(api, { deviceLabel: deviceLabel() });
      S.me = await api.me();
      account();
      toast('Passkey ajoutée');
    } catch (err) {
      toast(failure(err));
    }
  } else if (a === 'logout') {
    try {
      await api.logout();
    } finally {
      api.forget();
      close();
      signin();
    }
  } else if (a === 'delAccount') {
    if (!b.dataset.c) {
      b.dataset.c = '1';
      b.textContent = 'Confirmer : tout effacer';
      return;
    }
    try {
      await api.deleteAccount();
      api.forget();
      close();
      signin('Compte supprimé, avec ses plantes.');
    } catch (err) {
      toast(failure(err));
    }
  }
});

$('room').addEventListener('change', (e) => {
  S.room = e.target.value;
  sessionStorage.setItem('plantes:room', S.room);
  render();
});
dlg.addEventListener('click', (e) => {
  if (e.target === dlg) close();
});
// A chosen image (the file input; on a phone it may open the camera app): resized, then sent.
document.addEventListener('change', async (e) => {
  const t = e.target;
  if (t instanceof HTMLInputElement && t.dataset.f === 'photo' && t.files && t.files[0]) {
    const file = t.files[0];
    t.value = '';
    let blob;
    try {
      blob = await resizeFile(file);
    } catch {
      return toast('Image illisible : choisis une photo (JPEG, PNG, WebP…)');
    }
    sendPhoto(t.dataset.id, blob);
  } else if (t instanceof HTMLInputElement && t.dataset.f === 'addPhoto' && t.files && t.files[0]) {
    // the new plant's photo: kept here (resized) until the identification and the plant are sent
    const file = t.files[0];
    t.value = '';
    try {
      ADD.blob = await resizeFile(file);
    } catch {
      return toast('Image illisible : choisis une photo (JPEG, PNG, WebP…)');
    }
    if (ADD.url) URL.revokeObjectURL(ADD.url);
    ADD.url = URL.createObjectURL(ADD.blob);
    Object.assign(ADD, { res: null, pick: 0, msg: '' });
    drawIdentify();
  } else if (t.id === 'cmp-b' || t.id === 'cmp-a') {
    if (t.id === 'cmp-b') PH.before = t.value;
    else PH.after = t.value;
    drawPhotos();
  } else if (t.id === 'r-time' && t.value) {
    // the reminder's hour, saved as it is left
    try {
      const s = await api.patchSettings({ reminderTime: t.value });
      S.settings = { ...S.settings, ...s };
      if (reminder) reminder.time = s.reminderTime;
      toast(`Rappel vers ${s.reminderTime}`);
    } catch (err) {
      toast(failure(err));
    }
  }
});
document.addEventListener('input', (e) => {
  const t = e.target;
  if (t.id === 'cmp-r') slide(t.value);
  else if (t.id === 'cam-o') {
    const g = dc.querySelector('.cam .ghost');
    if (g) g.style.opacity = String(Number(t.value) / 100);
  }
});

dlg.addEventListener('close', () => {
  stopCamera();
  S.open = null;
});

// --- sign-in (passkey mode) ---

function signin(note = '') {
  $('v-main').hidden = true;
  $('v-signin').hidden = false;
  $('round').innerHTML = '';
  $('sum').textContent = 'Connecte-toi pour retrouver tes plantes';
  $('signin-note').textContent = note || (passkeysAvailable() ? '' : 'Les passkeys demandent une adresse sécurisée (https, ou localhost sur ce PC).');
}

$('signin').addEventListener('click', async () => {
  try {
    await signInWithPasskey(api);
    await start();
  } catch (e) {
    $('signin-note').textContent = e instanceof ApiError ? failure(e) : 'Connexion annulée.';
  }
});
$('signup').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await registerPasskey(api, { displayName: $('signup-name').value.trim(), deviceLabel: deviceLabel() });
    await start();
  } catch (err) {
    $('signin-note').textContent = err instanceof ApiError ? failure(err) : 'Création annulée.';
  }
});

// --- start ---

async function start() {
  // An invitation's link: its token waits in this tab, through a sign-in if need be (SPEC §5.11).
  const invited = invitationToken(location.pathname);
  if (invited) {
    sessionStorage.setItem(INVITE, invited);
    history.replaceState(null, '', '/');
  }
  try {
    take(await api.load());
    render();
    offerJoin();
    // A pot label's link: /p/<id> opens that plant's card, the three answers on top.
    const scanned = scannedPlantId(location.pathname);
    if (scanned) {
      history.replaceState(null, '', '/');
      if (get(scanned)) fiche(get(scanned), { scanned: true });
      else toast('Cette étiquette ne correspond à aucune de tes plantes');
    }
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) signin(sessionStorage.getItem(INVITE) ? 'Connecte-toi (ou crée ton compte) pour rejoindre le foyer qui t’invite.' : '');
    else {
      $('sum').textContent = failure(e);
    }
  }
}

window.addEventListener('online', start);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
start();
