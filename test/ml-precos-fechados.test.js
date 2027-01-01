// Mercado Livre sem preços pela API: para de insistir, não atrasa as outras lojas, e avisa quando a extensão para
const os = require('os'), fs = require('fs'), path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ofertou-mlfech-'));
process.env.DISABLE_MINER = '1';
process.env.DISABLE_AGENDA = '1';
const db = require('../src/db');
const settings = require('../src/settings');
const ml = require('../src/stores/mercadolivre');
const { http } = require('../src/util');
const chrome = require('../src/mineracao-ml-chrome');

require('../src/ganhos'); // tabela de avisos
const s = { ml_client_id: 'a', ml_client_secret: 'b' };
let liberado = false, precos = 0;
http.post = async () => ({ status: 200, data: { access_token: 't', expires_in: 21600 } });
http.get = async url => {
  if (url.includes('domain_discovery')) return { status: 200, data: [] };
  if (url.includes('products/search')) return { status: 200, data: { results: Array.from({ length: 50 }, (_, i) => ({ id: `MLB${i + 1}` })) } };
  if (url.endsWith('/items')) {
    precos++;
    return liberado ? { status: 200, data: { results: [{ item_id: 'MLB123456', price: 50, original_price: 100, currency_id: 'BRL' }] } } : { status: 403, data: {} };
  }
  return { status: 200, data: { name: 'Produto', pictures: [] } };
};

test('com os preços recusados, para em poucos pedidos e volta sozinho quando o Mercado Livre libera', async () => {
  const r = await ml.search('fone', s);
  assert.equal(r.status, 'blocked');
  assert.ok(precos <= 12, `fez ${precos} pedidos`);
  const antes = precos;
  assert.equal((await ml.search('tenis', s)).status, 'blocked');
  assert.equal(precos, antes, 'o termo seguinte não pede nada');
  liberado = true;
  ml._paraTestes({ recusaEm: Date.now() - 11 * 60000 });
  const d = await ml.search('tenis', s);
  assert.equal(d.status, 'ok');
  assert.equal(d.deals.length, 50);
});

test('avisa no painel quando a extensão fica 3 horas sem trazer busca, sem repetir, e o aviso some quando ela volta', () => {
  const abertas = () => db.all("SELECT titulo, texto FROM admin_notificacoes WHERE tipo = 'ml-chrome' AND lida = 0");
  const ultima = h => settings.set('ml_chrome_estado', JSON.stringify({ ultima: new Date(Date.now() - h * 3600000).toISOString() }));
  chrome.vigiar();
  assert.equal(abertas().length, 0, 'quem nunca usou a extensão não recebe aviso');
  ultima(1); chrome.vigiar(); assert.equal(abertas().length, 0);
  ultima(5); chrome.vigiar(); chrome.vigiar();
  assert.equal(abertas().length, 1);
  assert.match(abertas()[0].texto, /5 horas/);
  ultima(0); chrome.vigiar(); assert.equal(abertas().length, 0);
});
