// The health record's pieces of page (SPEC §5.12): pure functions from data to HTML, tested without a browser
// (tests/health-view.test.ts). The catalogue comes from the shared core (src/core/health.js), given by the caller.
import { esc, fmtDay } from './logic.js';

/** A local day's place on the calendar, in days; the days between two of them. */
const ord = (day) => {
  const [y, m, d] = String(day).split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 864e5;
};
const days = (from, to) => Math.round(ord(to) - ord(from));

/** A plant's health on its tile: « en soin », « soin à revoir », or nothing. */
export function santeTag(p) {
  const s = p && p.sante;
  if (!s || !s.enCours) return '';
  return s.aRevoir ? 'soin à revoir' : 'en soin';
}

/** An episode's line: « depuis le 1 déc. (J+6) · à revoir le 8 déc. », or « du 1 au 4 déc. (3 jours) » once healed. */
export function episodeLine(e, today) {
  if (e.statut === 'guérie') {
    const n = days(e.debut, e.fin || e.debut);
    return `du ${fmtDay(e.debut)} au ${fmtDay(e.fin || e.debut)} (${n} jour${n > 1 ? 's' : ''})`;
  }
  const since = `depuis le ${fmtDay(e.debut)} (J+${Math.max(0, days(e.debut, today))})`;
  if (!e.revoir) return `${since} · pas de date pour le revoir`;
  return `${since} · ${e.revoir <= today ? '<b>à revoir aujourd’hui</b>' : `à revoir le ${esc(fmtDay(e.revoir))}`}`;
}

/** An ailment of the catalogue as a doctor's sheet: what it looks like, why, what to do, how to avoid it. */
export function ailmentHtml(a, { kinds = {}, symptoms = {}, open = false } = {}) {
  if (!a) return '';
  return `<details class="mal"${open ? ' open' : ''}><summary><b>${esc(a.nom)}</b> <small class="meta">${esc(kinds[a.genre] || a.genre)}${a.isoler ? ' · contagieux' : ''}</small></summary>
 <p>${esc(a.signes)}</p>
 <p class="meta" style="margin:0 0 4px">Symptômes : ${a.symptomes.map((s) => esc(symptoms[s] || s)).join(' · ')}</p>
 <p><b>Causes.</b> ${esc(a.causes)}</p>
 <p style="margin:8px 0 4px"><b>Remèdes</b></p><ol style="margin:0;padding-left:20px">${a.remedes.map((r) => `<li>${esc(r)}</li>`).join('')}</ol>
 <p><b>Prévention.</b> ${esc(a.prevention)}</p></details>`;
}

/**
 * An episode in a plant's record: its name, its days, its follow-up, and what can be done next.
 * @param {object} e
 * @param {string} today
 * @param {{ ailment?: object | null, kinds?: object, symptoms?: object }} [o]
 */
export function episodeHtml(e, today, { ailment = null, kinds = {}, symptoms = {} } = {}) {
  const notes = (e.notes || []).map((n) => `<li><b>${esc(fmtDay(n.date))}</b><span>${esc(n.texte)}${n.userName ? ` · ${esc(n.userName)}` : ''}</span></li>`).join('');
  const due = e.statut === 'en cours' && e.revoir && e.revoir <= today;
  const acts = e.statut === 'en cours'
    ? `<div class="fm"><label>Suivi<input id="hn-${esc(e.id)}" maxlength="400" placeholder="Traitée au savon noir, moins d’amas…"></label><label>À revoir le<input id="hr-${esc(e.id)}" type="date" value="${esc(e.revoir || '')}" min="${esc(today)}"></label></div>
 <div class="row"><button class="btn" data-a="hlFollow" data-id="${esc(e.id)}">Noter le suivi</button><button class="btn ghost" data-a="hlHeal" data-id="${esc(e.id)}">Guérie</button><button class="btn ghost danger" data-a="hlDel" data-id="${esc(e.id)}">Supprimer</button></div>`
    : `<div class="row"><button class="btn ghost" data-a="hlReopen" data-id="${esc(e.id)}">Reprendre le soin</button><button class="btn ghost danger" data-a="hlDel" data-id="${esc(e.id)}">Supprimer</button></div>`;
  return `<div class="episode${due ? ' due' : ''}${e.statut === 'guérie' ? ' healed' : ''}"><p style="margin:0"><b>${esc(e.nom)}</b>${e.source === 'diagnostic' ? ' <small class="meta">(d’après le diagnostic)</small>' : ''}</p>
 <p class="meta" style="margin:2px 0 6px">${episodeLine(e, today)}</p>
 ${notes ? `<ul class="log">${notes}</ul>` : ''}
 ${e.statut === 'en cours' && ailment ? ailmentHtml(ailment, { kinds, symptoms }) : ''}
 ${acts}</div>`;
}

/** The symptoms as chips to tick, the ticked ones pressed. */
export function symptomChips(symptoms, ticked = []) {
  return `<div class="chips">${Object.entries(symptoms)
    .map(([id, label]) => `<button class="chip${ticked.includes(id) ? ' on' : ''}" data-a="hlSym" data-s="${esc(id)}" aria-pressed="${ticked.includes(id)}">${esc(label)}</button>`)
    .join('')}</div>`;
}

/** The ailments that fit the symptoms ticked, each to open as an episode; a word when none is ticked. */
export function suggestionsHtml(suggestions, ticked) {
  if (!ticked.length) return '<p class="meta">Coche ce que tu vois : les maux qui y correspondent s’affichent ici.</p>';
  if (!suggestions.length) return '<p class="meta">Aucun mal du guide ne montre ces symptômes : ouvre le soin sous un nom libre.</p>';
  return `<ul class="log pick">${suggestions
    .map((s) => `<li><span><b>${esc(s.ailment.nom)}</b><small class="meta">${s.communs.length} symptôme${s.communs.length > 1 ? 's' : ''} sur ${s.ailment.symptomes.length}</small></span><button class="mini wide" data-a="hlPick" data-m="${esc(s.ailment.id)}">Choisir</button></li>`)
    .join('')}</ul>`;
}

/** The household's episodes in progress, for the « Santé » screen: the plant, the ailment, the re-check. */
export function openEpisodesHtml(list, today) {
  if (!list.length) return '<p class="meta">Aucun soin en cours : toutes les plantes vont bien.</p>';
  return `<ul class="log pick">${list
    .map((e) => `<li><span><span><b>${esc(e.plante)}</b> · ${esc(e.nom)}</span><small class="meta">${episodeLine(e, today)}</small></span><button class="mini wide" data-a="open" data-id="${esc(e.plantId)}">Fiche</button></li>`)
    .join('')}</ul>`;
}

/** A diagnosis's problem that points into the catalogue, as a button opening the episode (SPEC §6.1, §5.12). */
export function diagnosisEpisodeButtons(d, photoId) {
  const probs = ((d && d.problemes) || []).filter((p) => p.mal);
  if (!probs.length) return '';
  return `<div class="row">${probs
    .map((p) => `<button class="btn ghost" data-a="hlFromDiag" data-m="${esc(p.mal)}" data-ph="${esc(photoId || '')}">Ouvrir un soin : ${esc(p.nom)}</button>`)
    .join('')}</div>`;
}
