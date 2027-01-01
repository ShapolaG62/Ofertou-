// Conferência das ofertas do Mercado Livre pela extensão do Chrome (a API recusa os preços para o site)
const os = require('os'), fs = require('fs'), path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ofertou-rastml-'));
process.env.DISABLE_MINER = '1';
process.env.DISABLE_AGENDA = '1';
const db = require('../src/db');
const offers = require('../src/offers');
const leitor = require('../src/leitor-ml');
const rastreio = require('../src/rastreio-precos');
const ml = require('../src/stores').getStore('mercadolivre');
leitor._paraTestes({ pausa: false, contato: Date.now() });

let n = 0;
const nova = () => { const id = `MLB${4000000000 + ++n}`; return offers.saveDeal(ml, { store_product_id: id, produto: `Panela ${n}`, preco_atual: 100, preco_anterior: 200, original_url: `https://produto.mercadolivre.com.br/MLB-${id.slice(3)}` }); };
const linha = id => db.get('SELECT * FROM offers WHERE id = ?', id);
// Faz o papel da extensão: pega a fila e devolve o que leu
const extensao = leitura => leitor.receber(leitor.pendentes('2.19.0').map(p => ({ item: p.item, produto: 'Panela', ...leitura(p) })));
async function conferir(id, leitura) { const p = rastreio.conferir(linha(id)); extensao(() => leitura); return p; }

test('preço igual fica, preço novo muda, promoção acabada ou anúncio fora do ar sai do site', async () => {
  let id = nova();
  db.run("UPDATE offers SET last_seen_at = datetime('now', '-20 hours') WHERE id = ?", id);
  assert.equal(await conferir(id, { preco: 100, preco_anterior: 200 }), 'igual');
  assert.ok(Date.now() - Date.parse(`${linha(id).last_seen_at}Z`) < 60000, 'conferida hoje: ganha mais 24 horas no site');
  assert.match(linha(id).produto, /^Panela \d/, 'o nome da oferta não muda');
  id = nova();
  assert.equal(await conferir(id, { preco: 120, preco_anterior: 200 }), 'mudou');
  assert.equal(linha(id).preco_atual, 120);
  id = nova();
  assert.equal(await conferir(id, { preco: 200, preco_anterior: null }), 'retirada');
  assert.equal(offers.isActive(id), false);
  id = nova();
  assert.equal(await conferir(id, { disponivel: false }), 'retirada');
  assert.equal(offers.isActive(id), false);
  id = nova();
  assert.equal(await conferir(id, { preco: 100, preco_anterior: null }), 'falha', 'mesmo preço sem o riscado: leitura incompleta, não tira');
  assert.ok(offers.isActive(id));
});

test('oferta com cupom: a página mostra o preço sem ele, e a oferta continua com o cupom', async () => {
  const id = nova();
  db.run("UPDATE offers SET preco_atual = 90, cupom_codigo = 'ML123', cupom_texto = '10% OFF', preco_sem_cupom = 100 WHERE id = ?", id);
  assert.equal(await conferir(id, { preco: 100, preco_anterior: 200 }), 'igual');
  assert.equal(linha(id).preco_atual, 90);
  assert.equal(linha(id).cupom_codigo, 'ML123');
});

test('confere 5 de uma vez, sem repetir a mesma oferta', async () => {
  db.run('DELETE FROM offers');
  for (let i = 0; i < 7; i++) nova();
  db.run('UPDATE offers SET conferido_em = NULL');
  const p = rastreio.conferirJuntas(rastreio.proxima('mercadolivre'));
  const antiga = leitor.pendentes();
  assert.equal(antiga.length, 2, 'extensão antiga recebe poucos por vez, para a mineração caber no minuto');
  const fila = [...antiga, ...leitor.pendentes('2.19.0')];
  assert.equal(new Set(fila.map(f => f.item)).size, 5);
  leitor.receber(fila.map(f => ({ item: f.item, produto: 'x', preco: 100, preco_anterior: 200 })));
  assert.deepEqual(await p, Array(5).fill('igual'));
});
