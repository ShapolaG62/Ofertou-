// Links da Magalu: sem o nome da loja repetido (dava erro 500), num banco temporário
const os = require('os'), fs = require('fs'), path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ofertou-magalu-'));
process.env.DISABLE_MINER = '1';
process.env.DISABLE_AGENDA = '1';
const db = require('../src/db');
const settings = require('../src/settings');
const offers = require('../src/offers');
const magalu = require('../src/stores/magalu');

const CERTO = '/perfume-2ml/p/ak3acbb9jc/pf/ppms/';
const produto = p => ({ id: 'ak3acbb9jc', title: 'Perfume 2ml', price: { price: '38.60', bestPrice: '18.81', fullPrice: '20.90' }, path: p });

test('o endereço do produto sai certo em qualquer formato que a Magalu mandar', () => {
  for (const p of [`/magazinefulano${CERTO}`, `/magazinefulano/fulano${CERTO}`, `/fulano${CERTO}`, CERTO, `/magazinefulano${CERTO}?seller_id=x`]) {
    const [d] = magalu.parse([produto(p)]);
    assert.equal(d.original_url, `https://www.magazineluiza.com.br${CERTO}`, p);
    assert.equal(magalu.affiliateLink(d, { magalu_store: 'magazinefulano' }), `https://www.magazinevoce.com.br/magazinefulano${CERTO}`);
  }
  assert.equal(magalu.caminhoDe('/magazinefulano/p/ak3acbb9jc/'), '/p/ak3acbb9jc/');
  assert.equal(magalu.caminhoDe('/magazine-luiza-caneca/p/ab12cd34/ud/x/'), '/magazine-luiza-caneca/p/ab12cd34/ud/x/');
  assert.equal(magalu.parse([produto('/busca/perfume/')]).length, 0);
});

test('as ofertas já guardadas com o link errado são arrumadas ao ligar', () => {
  settings.setMany ? settings.setMany({ magalu_store: 'magazinefulano' }) : db.run("INSERT OR REPLACE INTO settings (key, value) VALUES ('magalu_store', 'magazinefulano')");
  const [d] = magalu.parse([produto(CERTO)]);
  const id = offers.saveDeal(magalu, d, { settings: settings.getAll() });
  assert.ok(id);
  db.run('UPDATE offers SET original_url = ?, affiliate_url = ? WHERE id = ?', `https://www.magazineluiza.com.br/fulano${CERTO}`, `https://www.magazinevoce.com.br/magazinefulano/fulano${CERTO}`, id);
  assert.equal(offers.corrigirLinksMagalu(), 1);
  const o = db.get('SELECT original_url, affiliate_url FROM offers WHERE id = ?', id);
  assert.equal(o.original_url, `https://www.magazineluiza.com.br${CERTO}`);
  assert.equal(o.affiliate_url, `https://www.magazinevoce.com.br/magazinefulano${CERTO}`);
  assert.equal(offers.corrigirLinksMagalu(), 0);
});
