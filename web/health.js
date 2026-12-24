// The health record in the page (SPEC §5.12): a plant card's « Santé » (its episodes, opening one from the symptoms
// seen or from a diagnosis, following it, healing it) and the « Santé » screen (the episodes in progress and the guide
// of ailments). The catalogue is the shared core's, read offline; the writes need the network. Its HTML is
// web/health-view.js.
import { AILMENTS, KIND_LABEL, KINDS, SYMPTOMS, ailmentOf, suggestAilments } from '/core/health.js';
import { ApiError } from './api.js';
import { esc } from './logic.js';
import { ailmentHtml, diagnosisEpisodeButtons, episodeHtml, openEpisodesHtml, suggestionsHtml, symptomChips } from './health-view.js';

const VIEW = { kinds: KIND_LABEL, symptoms: SYMPTOMS };
const KIND_FILTER = { ravageur: 'Ravageurs', maladie: 'Maladies', culture: 'Erreurs de culture' };

/**
 * @param {{ api: any, $: (id: string) => any, show: () => void, toast: (t: string) => void, failure: (e: unknown) => string,
 *   today: () => string, opened: () => void, reload: (plantId: string) => Promise<void> }} page
 */
export function createHealth({ api, $, show, toast, failure, today, opened, reload }) {
  // the card's record (its plant, episodes) and the form to open one: the symptoms ticked, the ailment chosen
  const H = { plantId: null, episodes: [], form: false, ticked: [], mal: null, photoId: null, source: 'manuel' };

  /** The card's « Santé » section; its content is drawn by load(). */
  function section() {
    return `<div class="sec"><h3>Santé</h3><div id="sante" aria-live="polite"><p class="meta">Chargement…</p></div></div>`;
  }

  async function load(plantId) {
    if (H.plantId !== plantId) Object.assign(H, { plantId, episodes: [], form: false, ticked: [], mal: null, photoId: null, source: 'manuel' });
    try {
      H.episodes = (await api.episodes(plantId)).episodes;
    } catch (e) {
      if ($('sante')) $('sante').innerHTML = `<p class="meta">${esc(e instanceof ApiError && e.status === 0 ? 'Carnet de santé indisponible hors ligne.' : failure(e))}</p>`;
      return;
    }
    draw();
  }

  function draw() {
    const el = $('sante');
    if (!el) return;
    const day = today();
    const open = H.episodes.filter((e) => e.statut === 'en cours');
    const past = H.episodes.filter((e) => e.statut !== 'en cours');
    const list = open.map((e) => episodeHtml(e, day, { ailment: ailmentOf(e.mal), ...VIEW })).join('') || '<p class="meta" style="margin:0">Aucun soin en cours.</p>';
    const history = past.length
      ? `<details style="margin-top:8px"><summary class="meta">Antécédents (${past.length})</summary>${past.map((e) => episodeHtml(e, day, VIEW)).join('')}</details>`
      : '';
    el.innerHTML = `${list}${history}${H.form ? formHtml() : '<div class="row"><button class="btn ghost" data-a="hlNew">Noter un problème</button><button class="btn ghost" data-a="health">Guide des maux</button></div>'}`;
  }

  function formHtml() {
    const chosen = ailmentOf(H.mal);
    return `<div class="episode"><p style="margin:0 0 6px"><b>Nouveau soin</b></p>
 ${chosen ? `${ailmentHtml(chosen, { ...VIEW, open: true })}<div class="row"><button class="btn ghost" data-a="hlUnpick">Choisir un autre mal</button></div>`
    : `<p class="meta" style="margin:0 0 6px">Que vois-tu ?</p>${symptomChips(SYMPTOMS, H.ticked)}<div id="hl-sug">${suggestionsHtml(suggestAilments(H.ticked), H.ticked)}</div>
 <div class="fm"><label>Ou un nom libre<input id="hl-nom" maxlength="80" placeholder="Feuille mordue"></label></div>`}
 <div class="fm"><label>Remarqué le<input id="hl-debut" type="date" value="${esc(today())}" max="${esc(today())}"></label><label>Note<input id="hl-note" maxlength="400" placeholder="Ce que tu as vu, ce que tu as fait"></label></div>
 <div class="row"><button class="btn" data-a="hlOpen">Ouvrir le soin</button><button class="btn ghost" data-a="hlCancel">Annuler</button></div></div>`;
  }

  /** A write, then the card drawn again from the server; `then` changes the record's state before that redraw. */
  async function write(fn, done, then = () => {}) {
    try {
      const r = await fn();
      then();
      await reload(H.plantId);
      if (done) toast(done);
      return r;
    } catch (e) {
      toast(failure(e));
      return null;
    }
  }

  async function openEpisode() {
    const nom = $('hl-nom') ? $('hl-nom').value.trim() : '';
    if (!H.mal && !nom) return toast('Choisis un mal du guide ou donne-lui un nom');
    const body = { source: H.source, note: $('hl-note').value.trim() };
    if (H.mal) body.mal = H.mal;
    else body.nom = nom;
    if ($('hl-debut').value) body.debut = $('hl-debut').value;
    if (H.photoId) body.photoId = H.photoId;
    await write(() => api.addEpisode(H.plantId, body), 'Soin ouvert', () => Object.assign(H, { form: false, ticked: [], mal: null, photoId: null, source: 'manuel' }));
  }

  /** The card's actions (data-a starting with « hl »). */
  async function action(a, id, b) {
    if (a === 'hlNew') {
      Object.assign(H, { form: true, ticked: [], mal: null, photoId: null, source: 'manuel' });
      draw();
    } else if (a === 'hlCancel') {
      H.form = false;
      draw();
    } else if (a === 'hlSym') {
      const s = b.dataset.s;
      H.ticked = H.ticked.includes(s) ? H.ticked.filter((x) => x !== s) : [...H.ticked, s];
      b.classList.toggle('on');
      b.setAttribute('aria-pressed', String(H.ticked.includes(s)));
      if ($('hl-sug')) $('hl-sug').innerHTML = suggestionsHtml(suggestAilments(H.ticked), H.ticked);
    } else if (a === 'hlPick') {
      H.mal = b.dataset.m;
      draw();
    } else if (a === 'hlUnpick') {
      H.mal = null;
      draw();
    } else if (a === 'hlOpen') openEpisode();
    else if (a === 'hlFromDiag') {
      Object.assign(H, { form: true, ticked: [], mal: b.dataset.m, photoId: b.dataset.ph || null, source: 'diagnostic' });
      draw();
      if ($('sante')) $('sante').scrollIntoView({ block: 'nearest' });
    } else if (a === 'hlFollow') {
      const note = $(`hn-${id}`).value.trim();
      const revoir = $(`hr-${id}`).value || null;
      const e = H.episodes.find((x) => x.id === id);
      const patch = {};
      if (note) patch.note = note;
      if (revoir !== (e && e.revoir)) patch.revoir = revoir;
      if (!Object.keys(patch).length) return toast('Écris ce que tu as vu ou fait, ou change la date');
      write(() => api.patchEpisode(id, patch), 'Suivi noté');
    } else if (a === 'hlHeal') {
      const note = $(`hn-${id}`) ? $(`hn-${id}`).value.trim() : '';
      write(() => api.patchEpisode(id, { statut: 'guérie', ...(note && { note }) }), 'Guérie : bravo');
    } else if (a === 'hlReopen') write(() => api.patchEpisode(id, { statut: 'en cours' }), 'Soin repris');
    else if (a === 'hlDel') {
      if (!b.dataset.c) {
        b.dataset.c = '1';
        b.textContent = 'Supprimer ?';
        return;
      }
      write(() => api.deleteEpisode(id), 'Soin supprimé');
    } else if (a === 'hlKind') guideDraw(b.dataset.k);
  }

  // --- the « Santé » screen: the household's episodes in progress and the guide of ailments ---

  let kind = '';

  async function screen() {
    opened();
    $('dc').innerHTML = `<h2 id="dt" style="padding-right:48px">Santé des plantes</h2>
 <div class="sec"><h3>Soins en cours</h3><div id="hl-open"><p class="meta">Chargement…</p></div></div>
 <div class="sec"><h3>Guide des maux</h3><p class="meta" style="margin:0 0 8px">Les maux courants des plantes d’intérieur : à quoi les reconnaître, pourquoi, que faire. Sur la fiche d’une plante, « Noter un problème » les propose d’après ce que tu vois.</p>
 <div class="chips" id="hl-kinds"></div><div id="hl-guide"></div></div>`;
    show();
    guideDraw(kind);
    try {
      const list = (await api.openEpisodes()).episodes;
      if ($('hl-open')) $('hl-open').innerHTML = openEpisodesHtml(list, today());
    } catch (e) {
      if ($('hl-open')) $('hl-open').innerHTML = `<p class="meta">${esc(e instanceof ApiError && e.status === 0 ? 'Indisponible hors ligne.' : failure(e))}</p>`;
    }
  }

  function guideDraw(k) {
    kind = k || '';
    if (!$('hl-guide')) return;
    $('hl-kinds').innerHTML = ['', ...KINDS].map((x) => `<button class="chip${x === kind ? ' on' : ''}" data-a="hlKind" data-k="${esc(x)}" aria-pressed="${x === kind}">${esc(x ? KIND_FILTER[x] : 'Tous')}</button>`).join('');
    $('hl-guide').innerHTML = AILMENTS.filter((a) => !kind || a.genre === kind).map((a) => ailmentHtml(a, VIEW)).join('');
  }

  return { section, load, action, screen, diagnosisButtons: diagnosisEpisodeButtons };
}
