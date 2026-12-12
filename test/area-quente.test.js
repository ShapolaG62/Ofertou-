// Área quente: mapa de calor, áreas, produtos clicados, buscas e prioridade de mineração.
const os = require('os');
const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');

const PASTA = fs.mkdtempSync(path.join(os.tmpdir(), 'ofertou-aq-'));
process.env.DATA_DIR = PASTA;
process.env.DISABLE_MINER = '1';
process.env.DISABLE_AGENDA = '1';

const db = require('../src/db');
assert.ok(db.DB_PATH.startsWith(PASTA), 'os testes só rodam no banco temporário');
const aq = require('../src/area-quente');

function oferta(produto) {
  db.run(`INSERT INTO offers (store_id, store_product_id, produto, preco_atual, preco_anterior, desconto_pct, plataforma, original_url, categoria)
          VALUES ('magalu', ?, ?, 100, 200, 50, 'Magalu', 'https://www.magazineluiza.com.br/p/1', 'casa')`, String(Math.random()), produto);
  return db.get('SELECT id FROM offers ORDER BY id DESC LIMIT 1').id;
}

test('só páginas públicas entram no mapa', () => {
  assert.equal(aq.paginaDe('/'), '/');
  assert.equal(aq.paginaDe('/ofertas/celulares/iphone'), '/ofertas');
  assert.equal(aq.paginaDe('/loja/minha-loja'), '/loja');
  for (const p of ['/admin', '/central', '/cliente', '/api/offers', '/postagens']) assert.equal(aq.paginaDe(p), null, p);
  assert.equal(aq.receber({ p: '/admin', mov: [[1, 1, 1]] }).ok, false);
});

test('pontos, cliques e áreas são somados; valores fora do lugar são ignorados', () => {
  aq.receber({ p: '/', d: 'computador', nova: true, mov: [[10, 5, 3], [10, 5, 2], [99, 5, 1], [-1, 2, 1], ['x', 1, 1]], cli: [[20, 30]], areas: { 'Cartão de oferta': 2, 'a|b': 1 } });
  aq.receber({ p: '/ofertas/celulares', d: 'celular', nova: true, cli: [[5, 40], [5, 40]], areas: { Busca: 1 } });
  const m = aq.mapa({ pagina: '/', aparelho: 'computador', tipo: 'mov', dias: 7 });
  assert.deepEqual(m.pontos, [[10, 5, 5]]);
  assert.equal(m.visitas, 1);
  assert.deepEqual(aq.mapa({ pagina: '/', tipo: 'clique' }).pontos, [[20, 30, 1]]);
  assert.deepEqual(aq.mapa({ pagina: '/ofertas', aparelho: 'celular', tipo: 'clique' }).pontos, [[5, 40, 2]]);
  const r = aq.resumo({ dias: 7 });
  assert.ok(r.areas.some(a => a.area === 'Cartão de oferta' && a.n === 2));
  assert.ok(r.areas.some(a => a.area === 'a b'), 'o separador interno é limpo');
  assert.equal(r.paginas.length, 2);
});

test('produtos mais clicados e mais pesquisados viram prioridade de mineração', () => {
  const id = oferta('Air Fryer Mondial 4L Preta Family');
  const pouco = oferta('Liquidificador Arno Power');
  for (let i = 0; i < 5; i++) aq.cliqueProduto(id);
  aq.cliqueProduto(pouco); // 1 clique só: não entra
  for (let i = 0; i < 3; i++) aq.busca('Fone Bluetooth');
  aq.busca('um termo só uma vez');
  const r = aq.resumo({ dias: 7 });
  assert.equal(r.produtos[0].id, id);
  assert.equal(r.produtos[0].cliques, 5);
  assert.equal(r.buscas[0].termo, 'fone bluetooth');
  const prio = aq.prioridadeMineracao(10).map(p => p.termo);
  assert.deepEqual(prio, ['fone bluetooth', 'air fryer mondial']);
  assert.equal(aq.termoDoProduto('Smartphone Samsung Galaxy A15 128GB 4G'), 'smartphone samsung galaxy');
  assert.deepEqual(aq.prioridadeMineracao(0), [], '0 desliga a prioridade');
});

test('a mineração faz primeiro os termos de prioridade, sem perder o lugar da lista', async () => {
  const settings = require('../src/settings');
  const miner = require('../src/miner');
  settings.set('search_terms', 'geladeira | casa\nfogao | casa\nmicroondas | casa');
  const feitos = [];
  const loja = { id: 'lenta', name: 'Lenta', automatic: true, tempoMaxMin: 60, isReady: () => ({ ready: true }),
    search: async q => { feitos.push(q); return { status: 'ok', deals: [] }; } };
  miner._paraTestes({ pausa: 0 });
  settings.set('mining_cursor_lenta', '1');
  await miner._mineStore(loja, [{ query: 'fone bluetooth', cat: null, prioridade: true }], settings.getAll(), () => {});
  assert.deepEqual(feitos, ['fone bluetooth', 'fogao', 'microondas', 'geladeira']);
  assert.equal(settings.get('mining_cursor_lenta'), '1', 'deu a volta na lista e voltou ao mesmo lugar');
});
