// Briques d'interface : echappement, accordeons, panneau du bas, messages, actions.
// La politique de contenu interdit les onclick en ligne : chaque bouton porte
// data-a="nom" (et ses parametres en data-*), traite par delegation (voir on()).

export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const eur = (cents) => (cents == null ? '—' : (cents / 100).toFixed(2).replace('.', ',') + ' €');
export const fmtDate = (iso, o = { day: 'numeric', month: 'short' }) => new Date(iso + 'T12:00').toLocaleDateString('fr-BE', o);

// Date du jour (heure de l'appareil, pas UTC : apres minuit c'est bien le lendemain), decalee de n jours.
export const localDay = (n = 0) => { const d = new Date(); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export const isPc = () => window.matchMedia('(min-width: 900px)').matches;

// ---------- Actions par delegation ----------
const handlers = { click: {}, input: {}, change: {} };
export function on(kind, name, fn) { handlers[kind][name] = fn; }
for (const kind of ['click', 'input', 'change']) {
  document.addEventListener(kind, (ev) => {
    const attr = kind === 'click' ? 'a' : kind === 'input' ? 'in' : 'ch';
    const el = ev.target.closest(`[data-${attr}]`);
    if (!el) return;
    const fn = handlers[kind][el.dataset[attr]];
    if (!fn) return;
    if (kind === 'click') ev.preventDefault();
    fn(el, ev);
  });
}
// Entree dans un champ marque data-enter : declenche l'action indiquee.
document.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Enter') return;
  const el = ev.target.closest('[data-enter]');
  if (el && handlers.click[el.dataset.enter]) { ev.preventDefault(); handlers.click[el.dataset.enter](el, ev); }
});

// ---------- Accordeons ----------
// Etat memorise par appareil, separement mobile / PC ; sur PC tout est ouvert par defaut.
const accKey = () => (isPc() ? 'cabas-acc-pc' : 'cabas-acc');
function accState() {
  try { return JSON.parse(localStorage.getItem(accKey()) || '{}'); } catch { return {}; }
}
// def : true = ouvert par defaut partout, 'closed' = ferme par defaut meme sur PC.
export const isOpen = (id, def = false) => accState()[id] ?? (def === 'closed' ? false : isPc() || !!def);
export function toggleAcc(id, def) {
  const st = accState();
  st[id] = !isOpen(id, def);
  try { localStorage.setItem(accKey(), JSON.stringify(st)); } catch { /* stockage indisponible */ }
}
export function acc(id, { icon = '', title, sum = '', body, def = false }) {
  const o = isOpen(id, def);
  return `<section class="acc${o ? ' open' : ''}"><button class="acc-h" data-a="acc" data-id="${esc(id)}" data-def="${def === 'closed' ? 'closed' : def ? 1 : ''}" aria-expanded="${o}">
    ${icon ? `<span class="acc-i">${icon}</span>` : ''}<span class="grow"><b>${esc(title)}</b><span class="muted">${sum}</span></span><span class="acc-c">›</span></button>
    ${o ? `<div class="acc-b">${body}</div>` : ''}</section>`;
}

// ---------- Panneau (bas sur mobile, dialogue centre sur PC) ----------
export function sheet(html) {
  // Panneau deja ouvert que l'on redessine (ex. recherche a chaque lettre) : pas d'animation, sinon ca clignote.
  const again = !!document.querySelector('.sheet-bg:not(.pick-ov)');
  closeSheet();
  const bg = document.createElement('div');
  bg.className = again ? 'sheet-bg again' : 'sheet-bg';
  bg.innerHTML = `<div class="sheet" role="dialog" aria-modal="true"><button class="ib x" data-a="close" aria-label="Fermer"><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>${html}</div>`;
  bg.addEventListener('click', (e) => { if (e.target === bg) closeSheet(); });
  document.body.appendChild(bg);
  // Sur telephone, pas de clavier qui s'ouvre d'office (sauf champ marque autofocus).
  const first = bg.querySelector(isPc() ? 'input,select,textarea' : '[autofocus]');
  if (first) first.focus();
  return bg.querySelector('.sheet');
}
// Menu qui descend du haut de l'ecran (☰ des ecrans d'onglet).
export function topSheet(html) {
  closeSheet();
  const bg = document.createElement('div');
  bg.className = 'sheet-bg topbg';
  bg.innerHTML = `<div class="sheet topsheet" role="dialog" aria-modal="true"><button class="ib x" data-a="close" aria-label="Fermer"><svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>${html}</div>`;
  bg.addEventListener('click', (e) => { if (e.target === bg) closeSheet(); });
  document.body.appendChild(bg);
}
export function closeSheet() { document.querySelectorAll('.sheet-bg').forEach((e) => e.remove()); }
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });

// Confirmation : resout true / false.
export function confirmSheet({ title, text, ok = 'Confirmer', danger = false }) {
  return new Promise((resolve) => {
    const s = sheet(`<h3>${esc(title)}</h3><p class="muted">${text}</p><div class="row end"><button class="btn sec2" data-r="0">Annuler</button><button class="btn${danger ? ' danger' : ''}" data-r="1">${esc(ok)}</button></div>`);
    s.addEventListener('click', (e) => {
      const b = e.target.closest('[data-r]');
      if (b) { closeSheet(); resolve(b.dataset.r === '1'); }
    });
  });
}

// ---------- Message ----------
let toastTimer;
// action facultative : { label, a, id } -> toute la notification est cliquable (largeur de l'ecran) et
// declenche l'action data-a (ex. « ＋ prix » apres avoir coche un article).
export function toast(msg, isError = false, action = null) {
  let el = document.querySelector('.toast');
  if (!el) { el = document.createElement('div'); el.className = 'toast'; document.body.appendChild(el); }
  el.textContent = msg;
  delete el.dataset.a; delete el.dataset.id;
  el.classList.toggle('act', !!action);
  if (action) {
    el.dataset.a = action.a;
    if (action.id != null) el.dataset.id = action.id;
    const b = document.createElement('span');
    b.className = 'tact';
    b.textContent = action.label;
    el.appendChild(b);
  }
  el.classList.toggle('err', isError);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), isError ? 4500 : action ? (action.a === 'undo-last' ? 8000 : 4500) : 2400);
}

// Valeurs d'un formulaire (champs name=...) d'un conteneur.
export function formData(root) {
  const out = {};
  root.querySelectorAll('[name]').forEach((el) => {
    out[el.name] = el.type === 'checkbox' ? el.checked : el.value;
  });
  return out;
}

// Reglage de l'appareil : proposer de verifier le menu apres une cloture de liste (actif par defaut).
export const closeCheckOn = () => { try { return localStorage.getItem('cabas-close-check') !== '0'; } catch { return true; } };
export const setCloseCheck = (on) => { try { localStorage.setItem('cabas-close-check', on ? '1' : '0'); } catch { /* ignore */ } };

// « Annuler » generique : fn est appelee si l'on touche la notification (4,5 s).
let undoFn = null;
export function toastUndo(msg, fn) { undoFn = fn; toast(msg, false, { label: 'Annuler', a: 'undo-last' }); }
on('click', 'undo-last', async () => {
  document.querySelector('.toast')?.remove();
  const f = undoFn; undoFn = null;
  if (f) await f();
});

// Redessine l'ecran en gardant le meme champ de recherche (focus, curseur, clavier du telephone) : pas de clignotement.
export function renderKeep(id, fn) {
  const old = document.getElementById(id);
  fn();
  const nu = document.getElementById(id);
  if (old && nu && old !== nu) {
    const v = nu.value, pos = old.selectionStart;
    nu.replaceWith(old);
    old.value = v;
    old.focus();
    try { old.setSelectionRange(pos, pos); } catch { /* ignore */ }
  }
}
