// TikTok Shop — pela API oficial de afiliados para criadores (TikTok Shop Partner Center > Affiliate Creator API).
// O site do TikTok Shop bloqueia robôs; sem o app de parceiro e a conta de criador conectada não há coleta.
//
// Conferido na documentação oficial (partner.tiktokshop.com) em 2026-12-11:
//  • Assinatura: HMAC-SHA256 com o App Secret sobre  secret + caminho + {chave}{valor} das queries em ordem alfabética
//    (sem sign e access_token) + corpo JSON + secret; o token vai no cabeçalho x-tts-access-token.
//  • Busca: POST /affiliate_creator/202405/open_collaborations/products/search (até 20 por página, next_page_token).
//  • Link de afiliado: POST /affiliate_creator/202505/affiliate_sharing_links/general_publishers/generate_batch (até 50).
//  • Conta do criador: shop.tiktok.com/alliance/creator/auth?app_key=…&state=… → código → token
//    (auth.tiktok-shops.com/api/v2/token/get; vale 7 dias; renova com /api/v2/token/refresh).
const crypto = require('crypto');
const { http, round2, sleep } = require('../util');

const API = 'https://open-api.tiktokglobalshop.com';
const AUTH = 'https://auth.tiktok-shops.com';
const BUSCA = '/affiliate_creator/202405/open_collaborations/products/search';
const LINKS = '/affiliate_creator/202505/affiliate_sharing_links/general_publishers/generate_batch';
const PAGINAS = 3; // até 60 produtos por termo (a API devolve 20 por página)
let PAUSA = 800;   // entre as páginas do mesmo termo (os testes zeram)

// ── Assinatura (igual ao exemplo oficial em Node.js) ───────────────────────────
function assinar(caminho, query, corpo, segredo) {
  const params = Object.keys(query).filter(k => k !== 'sign' && k !== 'access_token').sort().map(k => `${k}${query[k]}`).join('');
  const texto = `${segredo}${caminho}${params}${corpo || ''}${segredo}`;
  return crypto.createHmac('sha256', segredo).update(texto).digest('hex');
}

async function chamar(caminho, { query = {}, corpo = null }, s) {
  const token = await tokenValido(s);
  const q = { app_key: s.tiktok_app_key, timestamp: Math.floor(Date.now() / 1000), ...query };
  const json = corpo ? JSON.stringify(corpo) : '';
  q.sign = assinar(caminho, q, json, s.tiktok_app_secret);
  const res = await http.post(`${API}${caminho}?${new URLSearchParams(q)}`, json, {
    headers: { 'content-type': 'application/json', 'x-tts-access-token': token },
    validateStatus: () => true, timeout: 20000,
  });
  const d = res.data || {};
  if (d.code !== 0) throw new Error(`API TikTok Shop: ${d.message || `HTTP ${res.status}`} (${d.code ?? res.status})`);
  return d.data || {};
}

// ── Conta do criador (OAuth) ───────────────────────────────────────────────────
// Os tokens ficam nas configurações (chaves internas, fora do formulário do painel).
const cfg = () => require('../settings');

function linkDeConexao(s, state) {
  return `https://shop.tiktok.com/alliance/creator/auth?app_key=${encodeURIComponent(s.tiktok_app_key)}&state=${encodeURIComponent(state)}`;
}

function guardarTokens(d) {
  const st = cfg();
  st.set('tiktok_access_token', d.access_token || '');
  st.set('tiktok_refresh_token', d.refresh_token || '');
  st.set('tiktok_token_expira', String(Number(d.access_token_expire_in) || 0));
  st.set('tiktok_refresh_expira', String(Number(d.refresh_token_expire_in) || 0));
  st.set('tiktok_criador', d.seller_name || d.open_id || '');
}

async function pedirToken(caminho, params) {
  const res = await http.get(`${AUTH}${caminho}`, { params, validateStatus: () => true, timeout: 20000 });
  const d = res.data || {};
  if (d.code !== 0 || !d.data?.access_token) throw new Error(`TikTok Shop recusou a conexão: ${d.message || `HTTP ${res.status}`}`);
  return d.data;
}

// Troca o código que volta da tela de autorização pelos tokens. Só aceita conta de CRIADOR (user_type 1).
async function trocarCodigo(code, s) {
  const d = await pedirToken('/api/v2/token/get', { app_key: s.tiktok_app_key, app_secret: s.tiktok_app_secret, auth_code: code, grant_type: 'authorized_code' });
  if (Number(d.user_type) !== 1) throw new Error('Essa conta não é de criador do TikTok Shop. Entre com a conta de criador (afiliado) para conectar.');
  guardarTokens(d);
  return d;
}

// Token de acesso válido: renova sozinho quando falta menos de 1 hora para vencer.
async function tokenValido(s) {
  const st = cfg();
  const agora = Math.floor(Date.now() / 1000);
  const acesso = st.get('tiktok_access_token'), vence = Number(st.get('tiktok_token_expira')) || 0;
  if (acesso && vence - agora > 3600) return acesso;
  const refresh = st.get('tiktok_refresh_token');
  if (!refresh) throw new Error('Conecte a conta de criador do TikTok Shop no painel.');
  const d = await pedirToken('/api/v2/token/refresh', { app_key: s.tiktok_app_key, app_secret: s.tiktok_app_secret, refresh_token: refresh, grant_type: 'refresh_token' });
  guardarTokens(d);
  return d.access_token;
}

// ── Produtos → ofertas ─────────────────────────────────────────────────────────
// Preço "por" = menor preço promocional dos SKUs; "de" = menor preço original. Sem desconto (ou fora do Brasil/em outra
// moeda), não é oferta.
function ofertaDe(p) {
  const por = Number(p.sales_price?.minimum_amount), de = Number(p.original_price?.minimum_amount);
  const moeda = p.sales_price?.currency || p.original_price?.currency;
  if (!(por > 0) || !(de > por) || (moeda && moeda !== 'BRL') || p.has_inventory === false) return null;
  return {
    store_product_id: String(p.id),
    produto: String(p.title || '').trim(),
    preco_atual: round2(por),
    preco_anterior: round2(de),
    imagem: p.main_image_url || null,
    original_url: p.detail_link || `https://shop.tiktok.com/view/product/${p.id}?region=BR`,
    affiliate_url: null, // preenchido em seguida pelo link de afiliado da API
    comissao_pct: p.commission?.rate != null ? Number(p.commission.rate) / 100 : null, // 3587 = 35,87%
    vendidos: p.units_sold != null ? Number(p.units_sold) : null,
  };
}

// Links de afiliado (com a comissão do criador) para os produtos encontrados, de 50 em 50
async function linksDeAfiliado(ids, s) {
  const links = {};
  for (let i = 0; i < ids.length; i += 50) {
    const d = await chamar(LINKS, { corpo: { material: { ids: ids.slice(i, i + 50), type: 'PRODUCT' } } }, s);
    for (const l of d.sharing_links || []) if (l.material_id && l.sharing_link) links[String(l.material_id)] = l.sharing_link;
  }
  return links;
}

async function search(query, s) {
  const palavras = String(query).trim().split(/\s+/).filter(Boolean).slice(0, 20);
  if (!palavras.length) return { status: 'ok', deals: [] };
  const deals = [], vistos = new Set();
  let pagina = '', aviso = null;
  for (let n = 0; n < PAGINAS; n++) {
    let d;
    try {
      d = await chamar(BUSCA, {
        query: { page_size: 20, sort_field: 'units_sold', sort_order: 'DESC', ...(pagina ? { page_token: pagina } : {}) },
        corpo: { title_keywords: palavras },
      }, s);
    } catch (err) {
      if (!deals.length) return { status: 'error', message: err.message, deals: [] };
      aviso = err.message; break; // já tem o que veio antes
    }
    for (const p of d.products || []) {
      const o = ofertaDe(p);
      if (o && !vistos.has(o.store_product_id)) { vistos.add(o.store_product_id); deals.push(o); }
    }
    pagina = d.next_page_token || '';
    if (!pagina) break;
    if (n < PAGINAS - 1) await sleep(PAUSA);
  }
  // Sem o link de afiliado a oferta ainda entra, com o link do produto (sem comissão), e avisa
  if (deals.length) {
    try {
      const links = await linksDeAfiliado(deals.map(o => o.store_product_id), s);
      for (const o of deals) o.affiliate_url = links[o.store_product_id] || null;
    } catch (err) { aviso = `links de afiliado: ${err.message}`; }
  }
  return { status: 'ok', deals, message: aviso ? `via API de afiliados (aviso: ${aviso})` : 'via API de afiliados' };
}

module.exports = {
  _paraTestes: ({ pausa } = {}) => { if (pausa !== undefined) PAUSA = pausa; },
  assinar,
  ofertaDe,
  linkDeConexao,
  trocarCodigo,
  id: 'tiktokshop',
  name: 'TikTok Shop',
  method: 'API oficial de afiliados do TikTok Shop (criador, mais vendidos, até 60 por termo)',
  automatic: true,
  isReady: s => {
    if (!s.tiktok_app_key || !s.tiktok_app_secret) return { ready: false, reason: 'Informe o App Key e o App Secret do app de parceiro do TikTok Shop no painel.' };
    if (!s.tiktok_refresh_token && !s.tiktok_access_token) return { ready: false, reason: 'Conecte a conta de criador do TikTok Shop no painel.' };
    return { ready: true };
  },
  search,
  // O link de afiliado vem da API na mineração; sem ele, fica o link do produto
  affiliateLink: offer => offer.affiliate_url || offer.original_url,
  matchesUrl: url => /(^|\/\/|\.)(shop\.tiktok\.com|tiktok\.com\/view\/product|vt\.tiktok\.com)/i.test(String(url)),
  productIdFromUrl: url => (String(url).match(/\/product\/(\d{6,})/) || [])[1] || null,
};
