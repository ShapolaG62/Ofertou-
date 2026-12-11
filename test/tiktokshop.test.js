// TikTok Shop pela Affiliate Creator API: assinatura, ofertas, páginas, links de afiliado e tokens (respostas simuladas).
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const test = require('node:test');
const assert = require('node:assert/strict');

const PASTA = fs.mkdtempSync(path.join(os.tmpdir(), 'ofertou-tiktok-'));
process.env.DATA_DIR = PASTA;
process.env.DISABLE_MINER = '1';
process.env.DISABLE_AGENDA = '1';

const db = require('../src/db');
assert.ok(db.DB_PATH.startsWith(PASTA), 'os testes só rodam no banco temporário');
const settings = require('../src/settings');
const { http } = require('../src/util');
const tts = require('../src/stores/tiktokshop');
const { getStore, storeFromUrl } = require('../src/stores');

test.after(() => { try { db.db.close(); } catch { /* */ } try { fs.rmSync(PASTA, { recursive: true, force: true }); } catch { /* */ } });
tts._paraTestes({ pausa: 0 });

const SEGREDO = 'segredo-teste';
const agora = () => Math.floor(Date.now() / 1000);
function configurar(tokenValidoPor = 86400) {
  settings.set('tiktok_app_key', 'chave123');
  settings.set('tiktok_app_secret', SEGREDO);
  settings.set('tiktok_access_token', 'TOKEN-ATUAL');
  settings.set('tiktok_refresh_token', 'REFRESH-1');
  settings.set('tiktok_token_expira', String(agora() + tokenValidoPor));
}

// Produto no formato da documentação (Search Open Collaboration Products 202405)
const produto = (id, por, de, extra = {}) => ({ id: String(id), title: `Produto ${id}`, has_inventory: true, units_sold: 120, sale_region: 'BR',
  main_image_url: `https://p16-oec-va.ibyteimg.com/${id}.webp`, detail_link: `https://shop.tiktok.com/view/product/${id}?region=BR`,
  sales_price: { currency: 'BRL', minimum_amount: String(por), maximum_amount: String(por) },
  original_price: { currency: 'BRL', minimum_amount: String(de), maximum_amount: String(de) },
  commission: { rate: 1250, currency: 'BRL', amount: '5.00' }, ...extra });

function simular({ paginas, links = true, refresh } = {}) {
  const post = http.post, get = http.get;
  const chamadas = [];
  http.post = async (url, corpo, opcoes) => {
    const u = new URL(url);
    chamadas.push({ caminho: u.pathname, query: Object.fromEntries(u.searchParams), corpo, headers: opcoes.headers });
    if (u.pathname.endsWith('/products/search')) {
      const i = u.searchParams.get('page_token') ? Number(u.searchParams.get('page_token')) : 0;
      const p = paginas[i];
      return { status: 200, data: { code: 0, data: { products: p, next_page_token: paginas[i + 1] ? String(i + 1) : '', total_count: 99 } } };
    }
    if (u.pathname.endsWith('/generate_batch')) {
      if (!links) return { status: 200, data: { code: 36009003, message: 'scope not granted' } };
      const ids = JSON.parse(corpo).material.ids;
      return { status: 200, data: { code: 0, data: { sharing_links: ids.map(id => ({ material_id: id, sharing_link: `https://www.tiktok.com/view/product/${id}?chain_key=afiliado` })) } } };
    }
    throw new Error('rota inesperada ' + u.pathname);
  };
  http.get = async (url, { params }) => {
    chamadas.push({ token: url, params });
    return refresh ? refresh(url, params) : { status: 500, data: {} };
  };
  return { chamadas, voltar: () => { http.post = post; http.get = get; } };
}

test('assinatura igual à do exemplo oficial: secret + caminho + {chave}{valor} ordenado (sem sign/access_token) + corpo + secret', () => {
  const q = { timestamp: 1623812664, app_key: '38abcd', page_size: 20, sign: 'x', access_token: 'y' };
  const corpo = '{"title_keywords":["fone"]}';
  const esperado = crypto.createHmac('sha256', SEGREDO)
    .update(`${SEGREDO}/caminho/teste` + 'app_key38abcdpage_size20timestamp1623812664' + corpo + SEGREDO).digest('hex');
  assert.equal(tts.assinar('/caminho/teste', q, corpo, SEGREDO), esperado);
});

test('busca: só ofertas em reais com desconto, 3 páginas no máximo, link de afiliado e chamadas assinadas', async () => {
  configurar();
  const sim = simular({ paginas: [
    [produto(1, 80, 100), produto(2, 50, 50), produto(3, 30, 60, { sales_price: { currency: 'USD', minimum_amount: '30' } })],
    [produto(4, 10, 40), produto(1, 80, 100)],
    [produto(5, 90, 120, { has_inventory: false }), produto(6, 15, 20)],
    [produto(7, 1, 99)],
  ] });
  try {
    const r = await tts.search('fone bluetooth', settings.getAll());
    assert.equal(r.status, 'ok');
    assert.deepEqual(r.deals.map(o => o.store_product_id), ['1', '4', '6'], 'sem desconto, em dólar, sem estoque e repetido ficam de fora');
    const o = r.deals[0];
    assert.deepEqual([o.preco_atual, o.preco_anterior, o.comissao_pct, o.vendidos], [80, 100, 12.5, 120]);
    assert.equal(o.affiliate_url, 'https://www.tiktok.com/view/product/1?chain_key=afiliado');
    const buscas = sim.chamadas.filter(c => c.caminho?.endsWith('/products/search'));
    assert.equal(buscas.length, 3, 'para na 3ª página');
    assert.deepEqual(JSON.parse(buscas[0].corpo).title_keywords, ['fone', 'bluetooth']);
    for (const c of buscas) {
      assert.equal(c.headers['x-tts-access-token'], 'TOKEN-ATUAL', 'token no cabeçalho, não na query');
      assert.ok(!('access_token' in c.query));
      const { sign, ...resto } = c.query;
      assert.equal(sign, tts.assinar(c.caminho, resto, c.corpo, SEGREDO), 'cada chamada assinada certo');
    }
    assert.equal(buscas[1].query.page_token, '1', 'usa o next_page_token');
  } finally { sim.voltar(); }
});

test('sem permissão de links: as ofertas entram com o link do produto e o aviso aparece', async () => {
  configurar();
  const sim = simular({ paginas: [[produto(10, 20, 40)]], links: false });
  try {
    const r = await tts.search('tênis', settings.getAll());
    assert.equal(r.deals.length, 1);
    assert.equal(r.deals[0].affiliate_url, null);
    assert.match(r.message, /links de afiliado/);
    assert.equal(getStore('tiktokshop').affiliateLink(r.deals[0]), r.deals[0].original_url);
  } finally { sim.voltar(); }
});

test('token perto de vencer é renovado sozinho e guardado', async () => {
  configurar(60); // vence em 1 minuto
  const sim = simular({ paginas: [[produto(20, 5, 10)]], refresh: (url, p) => {
    assert.match(url, /auth\.tiktok-shops\.com\/api\/v2\/token\/refresh$/);
    assert.deepEqual([p.grant_type, p.refresh_token, p.app_secret], ['refresh_token', 'REFRESH-1', SEGREDO]);
    return { status: 200, data: { code: 0, data: { access_token: 'TOKEN-NOVO', access_token_expire_in: agora() + 604800, refresh_token: 'REFRESH-2', refresh_token_expire_in: agora() + 9e6, user_type: 1 } } };
  } });
  try {
    await tts.search('relógio', settings.getAll());
    const busca = sim.chamadas.find(c => c.caminho?.endsWith('/products/search'));
    assert.equal(busca.headers['x-tts-access-token'], 'TOKEN-NOVO');
    assert.equal(settings.get('tiktok_refresh_token'), 'REFRESH-2');
  } finally { sim.voltar(); }
});

test('conectar: aceita só conta de criador e os tokens não aparecem no painel', async () => {
  configurar();
  let sim = simular({ refresh: () => ({ status: 200, data: { code: 0, data: { access_token: 'A', refresh_token: 'R', user_type: 0 } } }) });
  try { await assert.rejects(tts.trocarCodigo('codigo', settings.getAll()), /não é de criador/); } finally { sim.voltar(); }
  sim = simular({ refresh: (url, p) => {
    assert.match(url, /\/api\/v2\/token\/get$/);
    assert.equal(p.grant_type, 'authorized_code');
    return { status: 200, data: { code: 0, data: { access_token: 'A2', access_token_expire_in: agora() + 604800, refresh_token: 'R2', refresh_token_expire_in: agora() + 9e6, user_type: 1, seller_name: 'Criador Teste' } } };
  } });
  try {
    await tts.trocarCodigo('codigo', settings.getAll());
    assert.equal(settings.get('tiktok_access_token'), 'A2');
    const painel = settings.getForAdmin();
    assert.ok(!JSON.stringify(painel).includes('A2') && !JSON.stringify(painel).includes('R2'), 'tokens não vão para a tela');
    assert.equal(painel.tiktok_refresh_token_set, true);
  } finally { sim.voltar(); }
  assert.match(tts.linkDeConexao(settings.getAll(), 'abc'), /^https:\/\/shop\.tiktok\.com\/alliance\/creator\/auth\?app_key=chave123&state=abc$/);
});

test('pronta só com app e conta conectada; links do TikTok Shop reconhecidos', () => {
  const st = getStore('tiktokshop');
  assert.equal(st.isReady({}).ready, false);
  assert.equal(st.isReady({ tiktok_app_key: 'k', tiktok_app_secret: 's' }).ready, false, 'falta conectar o criador');
  assert.equal(st.isReady({ tiktok_app_key: 'k', tiktok_app_secret: 's', tiktok_refresh_token: 'r' }).ready, true);
  assert.equal(storeFromUrl('https://shop.tiktok.com/view/product/1729624807198591373?region=BR').id, 'tiktokshop');
  assert.equal(st.productIdFromUrl('https://www.tiktok.com/view/product/1730958349688804006?x=1'), '1730958349688804006');
});
