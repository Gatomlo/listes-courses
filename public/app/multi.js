// Ajout de plusieurs articles d'un coup (« lait, 2 beurre, œufs ») : decoupe, rapprochement
// avec les produits, apercu avant ajout, produits inconnus crees. Marche hors-ligne (operations).
import { esc, sheet, closeSheet, toast, on } from './ui.js';
import { sync, newOp, attempt, post, net } from './api.js';
import { S, hp, isManager, loadProducts } from './state.js';
import { catSubOptions } from './catalogue.js';

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// « 2 beurre », « 3x lait », « lait » -> { qty, name }
export function parseMulti(text) {
  return String(text || '').split(/[,;\n]+/).map((t) => t.trim()).filter(Boolean).map((t) => {
    const m = t.match(/^(\d+(?:[.,]\d+)?)\s*(?:x|×)?\s+(.+)$/i);
    return m ? { qty: Number(m[1].replace(',', '.')) || 1, name: m[2].trim() } : { qty: 1, name: t };
  });
}
// Phrase libre (« un paquet de pâtes et de quoi faire une sauce ») : l'IA decoupe si elle est configuree.
// Repli (pas d'IA, hors-ligne, erreur, delai) : decoupe par virgules ci-dessus.
export const looksFree = (text) => !!S.house?.ai && net.online && (/\s(et|avec|puis|de quoi|ainsi que)\s/i.test(text) || String(text).trim().split(/\s+/).length >= 4) && !/[,;\n]/.test(text);
async function aiEntries(text) {
  try {
    const r = await Promise.race([post(hp('/ai/items'), { text }, { timeout: 12000 }), new Promise((_, no) => setTimeout(() => no(new Error('délai')), 12000))]);
    return (r.items || []).map((i) => ({ qty: i.qty || 1, name: i.name })).filter((i) => i.name);
  } catch { return null; }
}
// Singulier / pluriel : « tomates » et « tomate » sont le meme produit (accents et casse deja ignores).
export const stem = (t) => norm(t).split(/\s+/).map((w) => (w.length > 3 ? w.replace(/(s|x)$/, '') : w)).join(' ');
function match(name) {
  const n = norm(name), st = stem(name);
  return S.products.find((p) => norm(p.name) === n) || S.products.find((p) => stem(p.name) === st) || S.products.find((p) => norm(p.name).startsWith(n)) || S.products.find((p) => norm(p.name).includes(n)) || null;
}

// Rayon propose pour un produit nouveau : celui du produit connu qui partage le plus de mots, sinon le premier.
function guessRayon(name) {
  const words = norm(name).split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
  let best = null, score = 0;
  for (const p of S.products) {
    const pw = norm(p.name).split(/[^a-z0-9]+/);
    const n = words.filter((w) => pw.includes(w)).length;
    if (n > score) { score = n; best = p; }
  }
  return best ? `${best.category_id}${best.subcategory_id ? `:${best.subcategory_id}` : ''}` : String((S.house.categories[0] || {}).id);
}
let pending = null; // { listId, entries, after }
const preview = () => sheet(`<h3>${isManager() ? 'Ajouter' : 'Suggérer'} ${pending.entries.length} article${pending.entries.length > 1 ? 's' : ''}</h3>
  <div class="group tiles">${pending.entries.map((e) => `<div class="item"><span class="grow"><b>${e.qty !== 1 ? `${String(e.qty).replace('.', ',')} × ` : ''}${esc(e.product ? e.product.name : e.name)}</b></span>${e.product ? '' : `<select class="txt w12" data-ch="multi-ray" data-i="${pending.entries.indexOf(e)}" aria-label="Rayon de ${esc(e.name)}">${catSubOptions(Number(String(e.rayon).split(':')[0]), Number(String(e.rayon).split(':')[1]) || null)}</select>`}</div>`).join('')}</div>
  ${pending.entries.some((e) => !e.product) ? '<p class="muted small">Nouveau produit : vérifiez son rayon.</p>' : ''}
  <div class="row end"><button class="btn sec2" data-a="close">Annuler</button><button class="btn" data-a="multi-ok">Ajouter</button></div>`);

// listId : liste ou ajouter ; after : rappel apres l'ajout (rechargement de l'ecran).
export async function multiAdd(listId, text, after) {
  let entries = null;
  if (looksFree(text)) { toast('L’IA lit votre phrase…'); entries = await aiEntries(text); }
  if (!entries || !entries.length) entries = parseMulti(text);
  if (!entries.length) return false;
  if (!S.products) await loadProducts();
  entries.forEach((e) => { e.product = match(e.name); if (!e.product) e.rayon = guessRayon(e.name); });
  // Rayon des produits nouveaux : l'IA (si configuree et en ligne) sinon le produit voisin ; reste modifiable dans l'apercu.
  const fresh = entries.filter((e) => !e.product);
  if (fresh.length && S.house?.ai && net.online) {
    try {
      const r = await Promise.race([post(hp('/ai/rayons'), { names: fresh.map((e) => e.name) }, { timeout: 8000 }), new Promise((_, no) => setTimeout(() => no(new Error('délai')), 8000))]);
      (r.rayons || []).forEach((v, k) => { if (v) fresh[k].rayon = v; });
    } catch { /* repli : produit voisin */ }
  }
  pending = { listId, entries, after };
  // Un seul produit connu : ajout direct ; sinon apercu.
  if (entries.length === 1 && entries[0].product) { await commit(); return true; }
  preview();
  return true;
}
async function commit() {
  const { listId, entries, after } = pending; pending = null;
  const ops = entries.map((e) => (e.product
    ? newOp({ type: 'item.add', list_id: listId, product_id: e.product.id, qty: e.qty })
    : newOp({ type: 'product.add', name: e.name, rayon: e.rayon, unit: 'paquet', list_id: listId, qty: e.qty })));
  closeSheet();
  const r = await attempt(() => sync(S.me.householdId, ops));
  if (r === undefined) return;
  toast(isManager() ? `${entries.length} article${entries.length > 1 ? 's' : ''} ajouté${entries.length > 1 ? 's' : ''}` : 'Suggestion envoyée au gestionnaire');
  if (entries.some((e) => !e.product)) loadProducts().catch(() => {});
  if (after) await after();
}
on('click', 'multi-ok', () => commit());
on('change', 'multi-ray', (el) => { if (pending) pending.entries[Number(el.dataset.i)].rayon = el.value; });

// Dictee (navigateurs qui savent : Chrome, Android, Safari recent) : le texte entendu remplit le champ ;
// « lait et beurre » devient « lait, beurre ».
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
export const micButton = (target, lines = false) => (SR ? `<button class="ib" type="button" data-a="mic" data-target="${target}"${lines ? ' data-lines="1"' : ''} aria-label="Dicter" title="Dicter">${'<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3"/></svg>'}</button>` : '');
export const stopDictation = () => { if (dictation) dictation.stop(); };
let dictation = null; // dictee continue en cours (ingredients : une ligne par phrase)
on('click', 'mic', (el) => {
  const input = document.getElementById(el.dataset.target);
  if (!SR || !input) return;
  if (dictation) { dictation.stop(); return; } // second appui : arret
  const r = new SR();
  r.lang = 'fr-FR'; r.interimResults = false;
  const lines = !!el.dataset.lines;
  if (lines) { r.continuous = true; dictation = r; }
  el.classList.add('rec');
  const done = () => { el.classList.remove('rec'); if (dictation === r) dictation = null; };
  r.onresult = (e) => {
    if (!document.body.contains(input)) { r.stop(); return; } // panneau ferme : la dictee s'arrete
    for (let i = e.resultIndex; i < e.results.length; i++) {
      if (!e.results[i].isFinal) continue;
      const raw = e.results[i][0].transcript.trim();
      // Ingredients : une ligne par phrase dictee ; liste d'articles : « et » devient une virgule.
      const t = lines ? raw : raw.replace(/\s+et\s+/gi, ', ');
      input.value = input.value.trim() ? `${input.value.replace(/[\s,]+$/, '')}${lines ? '\n' : ', '}${t}` : t;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  };
  r.onend = done;
  r.onerror = done;
  try { r.start(); } catch { done(); }
});
