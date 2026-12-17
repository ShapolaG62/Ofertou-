// O que deixava o site lento: a fila do rastreio percorria todas as ofertas da loja a cada conferência.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'gp-velocidade-'));
const db = require('../src/db');
const busca = require('../src/busca-ofertas');

const nova = (nome, preco = 100) => Number(db.run(`INSERT INTO offers (store_id, store_product_id, plataforma, produto, preco_atual, preco_anterior, desconto_pct, categoria, subcategoria, original_url)
  VALUES ('kabum', ?, 'KaBuM!', ?, ?, 200, 50, 'informatica', 'Outros', 'https://www.exemplo.test/p')`, nome, nome, preco).lastInsertRowid);

test('a fila do rastreio sai pronta do índice, sem ordenar', () => {
  const codigo = fs.readFileSync(path.join(__dirname, '../src/rastreio-precos.js'), 'utf8');
  const sql = /db\.get\(`(SELECT \* FROM offers WHERE store_id[\s\S]*?)`/.exec(codigo)[1];
  const plano = db.all(`EXPLAIN QUERY PLAN ${sql}`, 'kabum', '-24 hours', '-3 hours').map(r => r.detail).join(' | ');
  assert.match(plano, /idx_offers_fila/);
  assert.doesNotMatch(plano, /TEMP B-TREE/);
});

test('só o que muda as ofertas mostradas conta como versão nova', () => {
  const id = nova('Produto da versao');
  const antes = db.versaoOfertas();
  db.run('UPDATE offers SET link_clicks = link_clicks + 1 WHERE id = ?', id);
  db.run("UPDATE offers SET conferido_em = datetime('now') WHERE id = ?", id);
  db.run("UPDATE offers SET conferido_em = datetime('now', '-2 hours') WHERE id = ?", id);
  assert.equal(db.versaoOfertas(), antes);
  db.run("UPDATE offers SET conferido_em = datetime('now'), preco_atual = 90 WHERE id = ?", id);
  assert.notEqual(db.versaoOfertas(), antes);
});

test('trocar de página não repete nem perde ofertas, e a oferta esquecida sai de todas', async () => {
  const ids = Array.from({ length: 60 }, (_, i) => nova(`Teclado modelo ${i}`, 50 + i));
  await busca.atualizar();
  const pag = n => busca.buscar({ q: 'teclado', ordem: 'menor-preco', pagina: n }).itens.map(o => o.id);
  assert.deepEqual([...pag(1), ...pag(2), ...pag(3)], ids);
  busca.esquecer([ids[0]]);
  assert.equal(pag(1)[0], ids[1]);
  assert.equal(busca.buscar({ q: 'teclado' }).total, 59);
});

test('sitemap: conta até o mínimo pedido', () => {
  assert.equal(busca.temAoMenos('teclado', 59), true);
  assert.equal(busca.temAoMenos('teclado', 60), false);
});

test('mais pesquisados: só termos com ofertas no ar, sem travar o site', async () => {
  const ok = await busca.termosComOfertas(['zzzinexistente', 'teclado', 'monitor xyz'], 3, 30);
  assert.deepEqual(ok, ['teclado']);
});

test('os sorteios do painel mantêm todas as ofertas, uma vez cada', async () => {
  db.run('UPDATE offers SET comissao_extra_pct = 5 WHERE id % 3 = 0');
  await busca.atualizar();
  const todas = sem => { const l = []; for (let p = 1; p <= 4; p++) l.push(...busca.buscar({ sem, pagina: p }, { comissao: true }).itens.map(o => o.id)); return [...new Set(l)].sort((a, b) => a - b); };
  const total = busca.buscar({}, { comissao: true }).total;
  assert.equal(todas('abc').length, total);
  assert.deepEqual(todas('abc'), todas('xyz'));
});

test('a comissão da Shopee acha a próxima oferta pelo índice', () => {
  const shopee = require('../src/comissao-shopee');
  assert.equal(shopee.proxima(), undefined);
  const id = Number(db.run(`INSERT INTO offers (store_id, store_product_id, plataforma, produto, preco_atual, preco_anterior, desconto_pct, original_url)
    VALUES ('shopee', '1.2', 'Shopee', 'Caneca', 10, 20, 50, 'https://shopee.com.br/p')`).lastInsertRowid);
  assert.equal(shopee.proxima().id, id);
});

test('diagnóstico: aponta a função do site que segurou o servidor', async () => {
  const s = new (require('inspector').Session)();
  s.connect();
  const pedir = (m, p) => new Promise((ok, erro) => s.post(m, p, (e, r) => (e ? erro(e) : ok(r))));
  await pedir('Profiler.enable');
  await pedir('Profiler.start');
  await new Promise(r => setTimeout(r, 50));
  (function travaDeTeste() { const fim = Date.now() + 250; while (Date.now() < fim); })();
  await new Promise(r => setTimeout(r, 50));
  const { ms, funcoes } = require('../src/diagnostico').maiorTrecho((await pedir('Profiler.stop')).profile);
  s.disconnect();
  assert.ok(ms >= 200, `${ms}`);
  assert.ok(funcoes.some(([n]) => n.startsWith('travaDeTeste (test/velocidade.test.js')), JSON.stringify(funcoes));
});

test('Amazon: só lê os produtos com preço riscado', () => {
  const cartao = (asin, riscado) => `<div data-asin="${asin}" data-component-type="s-search-result"><h2>Produto ${asin}</h2>
    <span class="a-price"><span class="a-offscreen">R$ 50,00</span></span>${riscado ? '<span class="a-price a-text-price"><span class="a-offscreen">R$ 100,00</span></span>' : ''}<img class="s-image" src="https://x/${asin}.jpg"></div>`;
  const deals = require('../src/stores/amazon')._parse(`<html><script>var a = 1;</script>${cartao('B000000001', true)}${cartao('B000000002', false)}${cartao('B000000003', true)}<footer></footer></html>`);
  assert.deepEqual(deals.map(d => [d.store_product_id, d.preco_atual, d.preco_anterior]), [['B000000001', 50, 100], ['B000000003', 50, 100]]);
});
