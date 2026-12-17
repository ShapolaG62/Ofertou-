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
