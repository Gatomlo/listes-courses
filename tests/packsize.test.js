// Prix d'un même produit vendu en formats différents selon le magasin.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { start, household } = require('./helpers');

let server, thomas, h;
before(async () => { server = await start(); ({ thomas, h } = await household()); });
after(() => server.close());

test('relevé avec contenance : prix ramené à la contenance du produit', async () => {
  const f = (await thomas.get(h)).data;
  const [im, co] = f.stores.map((s) => s.id);
  const p = (await thomas.post(`${h}/products`, { name: 'Noix de pécan', category_id: f.categories[0].id, unit: 'kg', contenance: '100 g' })).data;
  // 100 g à 3,00 € chez IM ; 400 g à 8,00 € chez Colruyt = 2,00 € les 100 g
  await thomas.post(`${h}/products/${p.id}/records`, { store_id: im, price: '3,00' });
  const r = await thomas.post(`${h}/products/${p.id}/records`, { store_id: co, price: '8,00', cont_n: '400', cont_u: 'g' });
  assert.equal(r.data.prices[im].avg, 300);
  assert.equal(r.data.prices[co].avg, 200);
  assert.equal(r.data.best_store_id, co);
  assert.equal(r.data.records[0].cont, '400 g');
});

test('produit sans contenance : la première saisie la définit', async () => {
  const f = (await thomas.get(h)).data;
  const p = (await thomas.post(`${h}/products`, { name: 'Amandes', category_id: f.categories[0].id })).data;
  const r = await thomas.post(`${h}/products/${p.id}/records`, { store_id: f.stores[0].id, price: '2,50', cont_n: '250', cont_u: 'g' });
  assert.equal(r.data.contenance, '250 g');
});

test('liste : petite quantité moins chère dans le petit format, grande quantité dans le grand', async () => {
  const f = (await thomas.get(h)).data;
  const [im, co] = f.stores.map((s) => s.id);
  const p = (await thomas.get(`${h}/products`)).data.find((x) => x.name === 'Noix de pécan');
  const l = (await thomas.post(`${h}/lists`, { date: '2030-01-04', recurring: false })).data;
  const add = async (qty) => (await thomas.post(`${h}/lists/${l.id}/items`, { product_id: p.id, qty })).data;
  await add(1);
  let it = (await thomas.get(`${h}/lists/${l.id}`)).data.items.find((i) => i.product_id === p.id);
  assert.equal(it.best_store_id, im);              // 1 x 100 g : 3,00 € contre un sachet de 400 g à 8,00 €
  assert.equal(it.prices[co] * it.qty, 800);
  assert.equal(it.packs[co].size, '400 g');
  await thomas.patch(`${h}/items/${it.id}`, { qty: 8 });
  it = (await thomas.get(`${h}/lists/${l.id}`)).data.items.find((i) => i.product_id === p.id);
  assert.equal(it.best_store_id, co);              // 800 g : 2 sachets = 16,00 € contre 24,00 €
  assert.equal(it.prices[co] * it.qty, 1600);
});

test('promo avec format et relevé au cochage (opération hors-ligne) avec format', async () => {
  const f = (await thomas.get(h)).data;
  const [im, co] = f.stores.map((s) => s.id);
  const p = (await thomas.get(`${h}/products`)).data.find((x) => x.name === 'Noix de pécan');
  const l = (await thomas.post(`${h}/lists`, { date: '2030-02-01', recurring: false })).data;
  await thomas.post(`${h}/lists/${l.id}/items`, { product_id: p.id, qty: 4 });
  const get = async () => (await thomas.get(`${h}/lists/${l.id}`)).data.items.find((i) => i.product_id === p.id);
  // 400 g : Intermarché 4 x 3,00 = 12,00 € ; Colruyt 1 sachet = 8,00 €
  assert.equal((await get()).best_store_id, co);
  // Promo Intermarché : 400 g à 5,00 € -> 5,00 € pour 4 x 100 g
  await thomas.post(`${h}/promos`, { product_id: p.id, store_id: im, price: '5,00', cont_n: '400', cont_u: 'g', list_id: l.id });
  let it = await get();
  assert.equal(it.best_store_id, im);
  assert.equal(Math.round(it.prices[im] * it.qty), 500);
  assert.equal(it.promos.find((x) => x.store_id === im).cont, '400 g');
  // Relevé au cochage chez Intermarché : 400 g à 7,00 € (hors promo) -> 1,75 € les 100 g
  await thomas.post(`${h}/sync`, { ops: [{ op_id: 'rec-1', type: 'record.add', product_id: p.id, store_id: im, price: '7,00', cont_n: '400', cont_u: 'g' }] });
  const pr = (await thomas.get(`${h}/products/${p.id}`)).data;
  assert.equal(pr.records[0].cont, '400 g');
  assert.equal(pr.prices[im].avg, 238); // moyenne de 300 (100 g) et 175 (400 g ramené à 100 g)
});

test('prix au kg par magasin sur les articles', async () => {
  const f = (await thomas.get(h)).data;
  const [im, co] = f.stores.map((s) => s.id);
  const p = (await thomas.get(`${h}/products`)).data.find((x) => x.name === 'Noix de pécan');
  const l = (await thomas.post(`${h}/lists`, { date: '2030-03-01', recurring: false })).data;
  await thomas.post(`${h}/lists/${l.id}/items`, { product_id: p.id, qty: 1 });
  const it = (await thomas.get(`${h}/lists/${l.id}`)).data.items.find((i) => i.product_id === p.id);
  assert.equal(it.unit_per, 'kg');
  assert.equal(it.unit_prices[co], 2000);              // 8,00 € les 400 g = 20 €/kg
  assert.ok(it.unit_prices[co] < it.unit_prices[im]);   // moins cher au kg chez Colruyt (qui n'est pas conseillé pour 100 g)
  assert.equal(it.best_store_id, im);
});

test('import CSV : colonne format', async () => {
  const csv = 'nom;rayon;emballage;contenance;magasin;prix;format\nNoix de cajou;Épicerie;sachet;100 g;Colruyt;8,00;400 g\nNoix de cajou;Épicerie;sachet;100 g;Intermarché;3,00;\nPistaches;Épicerie;sachet;;Colruyt;4,00;beaucoup\n';
  const f = (await thomas.get(h)).data;
  const names = f.stores.map((s) => s.name);
  const text = csv.replace('Colruyt', names[1]).replace('Intermarché', names[0]).replace('Colruyt', names[1]);
  const r = (await thomas.post(`${h}/products/import`, { csv: text })).data;
  assert.equal(r.errors.length, 1);
  assert.match(r.errors[0].msg, /format/);
  const p = (await thomas.get(`${h}/products`)).data.find((x) => x.name === 'Noix de cajou');
  assert.equal(p.prices[f.stores[1].id].avg, 200);   // 8,00 € les 400 g = 2,00 € les 100 g
  assert.equal(p.prices[f.stores[0].id].avg, 300);
  const again = (await thomas.post(`${h}/products/import`, { csv: text })).data;
  assert.equal(again.records, 0);                    // réimport : rien de doublé
});

test('ticket : format par ligne et lu dans le libellé', async () => {
  const f = (await thomas.get(h)).data;
  const co = f.stores[1].id;
  const p = (await thomas.get(`${h}/products`)).data.find((x) => x.name === 'Noix de pécan');
  const op = (lines) => ({ op_id: `t-${Math.random()}`, at: Date.now(), type: 'receipt.save', store_id: co, date: '2030-04-01', raw_text: 'x', lines });
  await thomas.post(`${h}/sync`, { ops: [op([{ label: 'NOIX PECAN 400G', qty: 1, unit_price: '4,00', product_id: p.id, cont: '400 g' }])] });
  const pr = (await thomas.get(`${h}/products/${p.id}`)).data;
  assert.equal(pr.records[0].cont, '400 g');
  assert.equal(pr.records[0].source, 'ocr');
  const { sizeInLabel } = await import('../public/app/ticket.mjs');
  assert.equal(sizeInLabel('NOIX PECAN 400G'), '400 g');
  assert.equal(sizeInLabel('LAIT DEMI ECR 1L'), '1 L');
  assert.equal(sizeInLabel('PATES 6 X 33CL'), '6 x 33 cl');
  assert.equal(sizeInLabel('PAIN COMPLET'), '');
});

test('besoin exact des repas : emballages entiers comptés à partir de 210 g, pas des 300 g arrondis', async () => {
  const f = (await thomas.get(h)).data;
  const [im, co] = f.stores.map((s) => s.id);
  const p = (await thomas.post(`${h}/products`, { name: 'Amandes entières', category_id: f.categories[0].id, contenance: '100 g' })).data;
  await thomas.post(`${h}/products/${p.id}/records`, { store_id: im, price: '1,20' });
  await thomas.post(`${h}/products/${p.id}/records`, { store_id: co, price: '3,00', cont_n: '250', cont_u: 'g' });
  const l = (await thomas.post(`${h}/lists`, { date: '2030-07-01', recurring: false })).data;
  const d = (await thomas.post(`${h}/dishes`, { name: 'Cake aux amandes', portions: 4, ingredients: [{ product_id: p.id, qty: 210, unit: 'g' }] })).data;
  const mr = await thomas.post(`${h}/meals`, { date: '2030-07-02', slot: 'soir', dish_id: d.id, persons: 4, list_id: l.id });
  assert.equal(mr.status, 201, JSON.stringify(mr.data) + JSON.stringify(d).slice(0, 200));
  const it = (await thomas.get(`${h}/lists/${l.id}`)).data.items.find((i) => i.product_id === p.id);
  assert.equal(it.qty, 3);                          // 210 g arrondis à 3 x 100 g
  assert.equal(it.need, '210 g');
  assert.equal(it.packs[co].packs, 1);              // 1 sachet de 250 g suffit
  assert.equal(it.packs[co].left, '40 g');
  assert.equal(it.prices[co] * it.qty, 300);
  assert.equal(it.best_store_id, co);               // 3,00 € contre 3 x 1,20 € = 3,60 €
  // + 1 emballage saisi à la main : 1 sachet de plus que les 210 g des repas
  await thomas.patch(`${h}/items/${it.id}`, { qty: 4 });
  const it2 = (await thomas.get(`${h}/lists/${l.id}`)).data.items.find((i) => i.product_id === p.id);
  assert.equal(it2.packs[co].packs, 2);
});

test('recette en paquets : 1 paquet reste 1 paquet, quel que soit le format du magasin', async () => {
  const f = (await thomas.get(h)).data;
  const [im, co] = f.stores.map((s) => s.id);
  const p = (await thomas.post(`${h}/products`, { name: 'Gouda', category_id: f.categories[0].id, unit: 'paquet', contenance: '500 g' })).data;
  await thomas.post(`${h}/products/${p.id}/records`, { store_id: co, price: '3,11' });
  await thomas.post(`${h}/products/${p.id}/records`, { store_id: im, price: '2,99', cont_n: '300', cont_u: 'g' });
  const l = (await thomas.post(`${h}/lists`, { date: '2030-08-01', recurring: false })).data;
  const d = (await thomas.post(`${h}/dishes`, { name: 'Croque', portions: 4, ingredients: [{ product_id: p.id, qty: 1 }] })).data;
  await thomas.post(`${h}/meals`, { date: '2030-08-02', slot: 'soir', dish_id: d.id, persons: 4, list_id: l.id });
  const it = (await thomas.get(`${h}/lists/${l.id}`)).data.items.find((i) => i.product_id === p.id);
  assert.equal(it.qty, 1);
  assert.equal(it.packs[im].packs, 1);
  assert.equal(it.prices[im] * it.qty, 299);
  assert.equal(it.prices[co] * it.qty, 311);
  // Ajout a la main : chaque unite est un paquet de plus.
  await thomas.patch(`${h}/items/${it.id}`, { qty: 3 });
  const it2 = (await thomas.get(`${h}/lists/${l.id}`)).data.items.find((i) => i.product_id === p.id);
  assert.equal(it2.packs[im].packs, 3);
  assert.equal(Math.round(it2.prices[im] * it2.qty), 897);
});

test('ajout dans une unité choisie : converti en emballages, compté au poids, reporté', async () => {
  const f = (await thomas.get(h)).data;
  const im = f.stores[0].id;
  const p = (await thomas.post(`${h}/products`, { name: 'Emmental', category_id: f.categories[0].id, unit: 'paquet', contenance: '500 g' })).data;
  await thomas.post(`${h}/products/${p.id}/records`, { store_id: im, price: '4,00', cont_n: '250', cont_u: 'g' });
  const l = (await thomas.post(`${h}/lists`, { date: '2030-09-01', recurring: false })).data;
  const get = async () => (await thomas.get(`${h}/lists/${l.id}`)).data.items.find((i) => i.product_id === p.id);
  await thomas.post(`${h}/lists/${l.id}/items`, { product_id: p.id, qty: 1, in_unit: 'kg' });
  let it = await get();
  assert.equal(it.qty, 2);                 // 1 kg = 2 emballages de référence
  assert.equal(it.qty_unit, 'g');
  assert.equal(it.packs[im].packs, 4);     // 1 kg en paquets de 250 g
  await thomas.patch(`${h}/items/${it.id}`, { qty: 3, in_unit: '' });
  it = await get();
  assert.equal(it.qty_unit, null);
  assert.equal(it.packs[im].packs, 3);     // 3 paquets
  assert.equal((await thomas.post(`${h}/lists/${l.id}/items`, { product_id: p.id, qty: 2, in_unit: 'pc' })).status, 400);
});
