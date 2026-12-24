// The stock and the shopping list (SPEC §5.10): its screen in the page's dialog, loaded when opened; its writes need
// the network. Moved out of app.js (it stays its own screen: the page gives it the API and its helpers).
import { ApiError } from './api.js';
import { STOCK_CATEGORIES, coursesText, esc, stockGroups, stockLine } from './logic.js';

/**
 * @param {{ api: any, $: (id: string) => any, show: () => void, toast: (t: string) => void, failure: (e: unknown) => string, opened: () => void }} page
 */
export function createStock({ api, $, show, toast, failure, opened }) {
  const ST = { items: [], courses: [], edit: null };

  async function open() {
    opened();
    $('dc').innerHTML = '<h2 id="dt" style="padding-right:48px">Stock et courses</h2><div id="stk"><p class="meta">Chargement…</p></div>';
    show();
    try {
      Object.assign(ST, await api.stock());
    } catch (e) {
      if ($('stk')) $('stk').innerHTML = `<p class="meta">${esc(e instanceof ApiError && e.status === 0 ? 'Stock indisponible hors ligne.' : failure(e))}</p>`;
      return;
    }
    draw();
  }

  function draw() {
    if (!$('stk')) return;
    const e = ST.edit ? ST.items.find((i) => i.id === ST.edit) : null;
    const row = (i) => `<li><span><b>${esc(i.nom)}</b><small class="meta">${esc(stockLine(i))}</small></span><span class="qty">
    <button class="mini" data-a="stkMove" data-id="${esc(i.id)}" data-d="-1" aria-label="Retirer 1 ${esc(i.unite)} de ${esc(i.nom)}">−</button>
    <button class="mini" data-a="stkMove" data-id="${esc(i.id)}" data-d="1" aria-label="Ajouter 1 ${esc(i.unite)} à ${esc(i.nom)}">+</button>
    <button class="mini" data-a="stkEdit" data-id="${esc(i.id)}" aria-label="Modifier ${esc(i.nom)}">✎</button>
    <button class="mini" data-a="stkDel" data-id="${esc(i.id)}" aria-label="Supprimer ${esc(i.nom)}">×</button></span></li>`;
    $('stk').innerHTML = `<div class="sec"><h3>À acheter</h3>${ST.courses.length
      ? `<ul class="log stk">${ST.courses.map((i) => `<li><span><b>${esc(i.nom)}</b><small class="meta">${esc(stockLine(i))}</small></span></li>`).join('')}</ul><div class="row"><button class="btn ghost" data-a="stkShare">${navigator.share ? 'Partager la liste' : 'Copier la liste'}</button></div>`
      : '<p class="meta" style="margin:0">Rien à racheter : tout est au-dessus de son seuil.</p>'}</div>
  <div class="sec"><h3>Stock</h3>${stockGroups(ST.items).map((g) => `<h4 class="stk-g">${esc(g.label)}</h4><ul class="log stk">${g.items.map(row).join('')}</ul>`).join('') || '<p class="meta" style="margin:0">Rien encore : ajoute ton terreau, ton engrais, tes pots.</p>'}</div>
  <div class="sec"><h3>${e ? `Modifier ${esc(e.nom)}` : 'Ajouter au stock'}</h3><div class="fm">
   <label>Nom<input id="k-nom" maxlength="80" placeholder="Terreau plantes vertes" value="${esc(e ? e.nom : '')}"></label>
   <label>Catégorie<select id="k-cat">${Object.keys(STOCK_CATEGORIES).map((k) => `<option value="${k}"${k === (e ? e.categorie : 'terreau') ? ' selected' : ''}>${STOCK_CATEGORIES[k]}</option>`).join('')}</select></label>
   <label>Quantité<input id="k-q" type="number" inputmode="decimal" min="0" step="any" value="${esc(e ? e.quantite : '')}"></label>
   <label>Unité<input id="k-u" maxlength="16" placeholder="L, kg, pièces…" value="${esc(e ? e.unite : '')}"></label>
   <label>À racheter à (seuil)<input id="k-s" type="number" inputmode="decimal" min="0" step="any" value="${esc(e ? e.seuil : '')}"></label></div>
   <div class="row"><button class="btn" data-a="stkSave">${e ? 'Enregistrer' : 'Ajouter'}</button>${e ? '<button class="btn ghost" data-a="stkCancel">Annuler</button>' : ''}</div></div>`;
  }

  async function write(fn, done) {
    try {
      await fn();
      Object.assign(ST, await api.stock());
      draw();
      if (done) toast(done);
    } catch (err) {
      toast(failure(err));
    }
  }

  function save() {
    const v = (k) => $(k).value.trim();
    const item = { nom: v('k-nom'), categorie: v('k-cat'), quantite: Number(v('k-q')) || 0, unite: v('k-u'), seuil: Number(v('k-s')) || 0 };
    if (!item.nom) return toast('Donne un nom à cet article');
    const id = ST.edit;
    ST.edit = null;
    write(() => (id ? api.patchStock(id, item) : api.addStock(item)), id ? 'Stock modifié' : 'Ajouté au stock');
  }

  async function share() {
    const text = coursesText(ST.courses);
    try {
      if (navigator.share) await navigator.share({ title: 'Courses pour les plantes', text });
      else {
        await navigator.clipboard.writeText(text);
        toast('Liste copiée');
      }
    } catch {
      /* sharing cancelled */
    }
  }

  /**
   * One of the screen's buttons (`data-a` stk…): true when it was one.
   * @param {string} a @param {string} id @param {HTMLElement} b
   */
  function action(a, id, b) {
    if (a === 'stkMove') write(() => api.patchStock(id, { delta: Number(b.dataset.d) }));
    else if (a === 'stkEdit') {
      ST.edit = id;
      draw();
      if ($('k-nom')) $('k-nom').focus();
    } else if (a === 'stkCancel') {
      ST.edit = null;
      draw();
    } else if (a === 'stkSave') save();
    else if (a === 'stkShare') share();
    else if (a === 'stkDel') {
      if (!b.dataset.c) {
        b.dataset.c = '1';
        b.textContent = 'Supprimer ?';
        return true;
      }
      write(() => api.deleteStock(id), 'Retiré du stock');
    } else return false;
    return true;
  }

  return { open, action };
}
