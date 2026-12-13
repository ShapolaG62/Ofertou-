// Rastreio de preços: preço novo atualiza o site; promoção acabada ou produto fora da loja tira a oferta do site.
const os = require('os');
const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');

const PASTA = fs.mkdtempSync(path.join(os.tmpdir(), 'ofertou-rastreio-'));
process.env.DATA_DIR = PASTA;
process.env.DISABLE_MINER = '1';
process.env.DISABLE_AGENDA = '1';

const db = require('../src/db');
assert.ok(db.DB_PATH.startsWith(PASTA), 'os testes só rodam no banco temporário');
const offers = require('../src/offers');
const { getStore } = require('../src/stores');

// Leitura da loja simulada: cada teste diz o que a "loja" responde
let resposta = null;
require('../src/ler-na-loja').lerNaLoja = async () => resposta;
const rastreio = require('../src/rastreio-precos');

const kabum = getStore('kabum');
let n = 0;
function oferta(preco = 100, anterior = 200) {
  const pid = String(1000 + ++n);
  return offers.saveDeal(kabum, { store_product_id: pid, produto: `Produto de teste ${n}`, preco_atual: preco, preco_anterior: anterior,
    original_url: `https://www.kabum.com.br/produto/${pid}` });
}
const linha = id => db.get('SELECT * FROM offers WHERE id = ?', id);
const noAr = id => offers.isActive(id);

test('preço mudou e ainda tem desconto: o site mostra o preço novo', async () => {
  const id = oferta(100, 200);
  resposta = { deal: { store_product_id: linha(id).store_product_id, produto: 'Produto', preco_atual: 120, preco_anterior: 200, original_url: linha(id).original_url } };
  assert.equal(await rastreio.conferir(linha(id)), 'mudou');
  assert.equal(linha(id).preco_atual, 120);
  assert.equal(linha(id).desconto_pct, 40);
  assert.ok(linha(id).conferido_em);
  assert.ok(noAr(id));
  assert.ok(db.get('SELECT 1 FROM price_history WHERE offer_id = ? AND price = 120', id));
});

test('mesmo preço: continua no ar e marca como conferida', async () => {
  const id = oferta(100, 200);
  resposta = { deal: { store_product_id: linha(id).store_product_id, preco_atual: 100, preco_anterior: 200 } };
  assert.equal(await rastreio.conferir(linha(id)), 'igual');
  assert.ok(noAr(id));
});

test('promoção acabou (sem preço riscado ou desconto pequeno): sai do site', async () => {
  const a = oferta(100, 200);
  resposta = { deal: { store_product_id: linha(a).store_product_id, preco_atual: 198, preco_anterior: 200 } };
  assert.equal(await rastreio.conferir(linha(a)), 'retirada');
  assert.equal(noAr(a), false);
  assert.ok(linha(a).retirada_em);
  const b = oferta(100, 200);
  resposta = { disponivel: false };
  assert.equal(await rastreio.conferir(linha(b)), 'retirada');
  assert.equal(noAr(b), false);
});

test('loja não respondeu: não mexe na oferta', async () => {
  const id = oferta(100, 200);
  resposta = null;
  assert.equal(await rastreio.conferir(linha(id)), 'falha');
  assert.ok(noAr(id));
  assert.equal(linha(id).preco_atual, 100);
});

test('a mineração também tira a oferta quando a loja mostra o desconto acabado', () => {
  const id = oferta(100, 200);
  const pid = linha(id).store_product_id;
  assert.equal(offers.saveDeal(kabum, { store_product_id: pid, produto: 'Produto', preco_atual: 199, preco_anterior: 200, original_url: linha(id).original_url }), null);
  assert.equal(noAr(id), false);
  // sem preço riscado na leitura não dá para saber: fica
  const outra = oferta(100, 200);
  offers.saveDeal(kabum, { store_product_id: linha(outra).store_product_id, produto: 'Produto', preco_atual: 100, original_url: linha(outra).original_url });
  assert.ok(noAr(outra));
  // achou de novo com desconto: volta
  offers.saveDeal(kabum, { store_product_id: pid, produto: 'Produto', preco_atual: 90, preco_anterior: 200, original_url: linha(id).original_url });
  assert.ok(noAr(id));
});

test('a fila confere primeiro as que nunca foram conferidas e pula as recentes', () => {
  db.run("UPDATE offers SET conferido_em = datetime('now') WHERE store_id = 'kabum'");
  assert.equal(rastreio.proxima('kabum'), undefined);
  const nova = oferta(50, 100);
  db.run('UPDATE offers SET conferido_em = NULL WHERE id = ?', nova);
  assert.equal(rastreio.proxima('kabum').id, nova);
  const p = rastreio.painel();
  assert.ok(p.lojas.some(l => l.id === 'kabum' && l.no_ar > 0));
});
