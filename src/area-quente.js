// Área quente (Painel → Área quente): mapa de calor do site e o que as pessoas mais clicam e procuram.
//  • Onde o mouse passa e onde clicam em cada página (só de quem aceitou os cookies de estatística, sem identificar
//    ninguém: só a posição, contada por quadradinho e por dia). Celular conta os toques.
//  • Áreas mais clicadas (botões, cartões de oferta, menus...), produtos mais clicados e termos mais procurados, por dia.
//  • Prioridade de mineração: os termos mais procurados e os produtos mais clicados dos últimos dias entram primeiro em
//    cada rodada da mineração (src/miner.js).
// Os dados ficam 60 dias. Nada é gravado a cada movimento: junta na memória e grava a cada minuto.
const db = require('./db');

db.db.exec(`
  CREATE TABLE IF NOT EXISTS aq_pontos (
    dia TEXT NOT NULL, pagina TEXT NOT NULL, aparelho TEXT NOT NULL, tipo TEXT NOT NULL,
    x INTEGER NOT NULL, y INTEGER NOT NULL, n INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (dia, pagina, aparelho, tipo, x, y)
  );
  CREATE TABLE IF NOT EXISTS aq_areas (
    dia TEXT NOT NULL, pagina TEXT NOT NULL, area TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (dia, pagina, area)
  );
  CREATE TABLE IF NOT EXISTS aq_contagem (
    dia TEXT NOT NULL, tipo TEXT NOT NULL, chave TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (dia, tipo, chave)
  );
  CREATE TABLE IF NOT EXISTS aq_visitas (
    dia TEXT NOT NULL, pagina TEXT NOT NULL, aparelho TEXT NOT NULL, n INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (dia, pagina, aparelho)
  );
`);

const COLUNAS = 50;          // a largura da página vira 50 colunas (a posição não depende do tamanho da tela)
const LINHA_PX = 20;         // cada linha é uma faixa de 20 px da página
const MAX_LINHAS = 1500;     // até 30.000 px de altura
const DIAS_GUARDADOS = 60;
const hoje = () => new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10); // dia em Brasília

// Páginas públicas que entram no mapa (áreas privadas nunca)
const PAGINAS = { '/': 'Página inicial', '/ofertas': 'Categorias (/ofertas/...)', '/loja': 'Lojas parceiras (/loja/...)', '/ajuda': 'Ajuda',
  '/anuncie': 'Anuncie', '/ferramenta': 'Ferramenta para afiliados', '/assinar': 'Assinar plano', '/conta': 'Entrar / Minha conta', '/grupo': 'Página do grupo' };
function paginaDe(caminho) {
  const p = String(caminho || '').split('?')[0].toLowerCase();
  if (p === '/' || p === '/index.html') return '/';
  const raiz = `/${p.split('/')[1] || ''}`.replace(/\.html$/, '');
  return PAGINAS[raiz] ? raiz : null;
}

// ── Junta na memória e grava a cada minuto ──────────────────────────────────
let pontos = new Map(), areas = new Map(), contagens = new Map(), visitas = new Map();
let timer = null;
const somar = (mapa, chave, n = 1) => mapa.set(chave, (mapa.get(chave) || 0) + n);
function agendar() {
  if (!timer) { timer = setTimeout(gravar, 60 * 1000); timer.unref?.(); }
}
function gravar() {
  timer = null;
  const [p, a, c, v] = [pontos, areas, contagens, visitas];
  pontos = new Map(); areas = new Map(); contagens = new Map(); visitas = new Map();
  try {
    db.transaction(() => {
      for (const [k, n] of p) db.run(`INSERT INTO aq_pontos (dia, pagina, aparelho, tipo, x, y, n) VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(dia, pagina, aparelho, tipo, x, y) DO UPDATE SET n = n + excluded.n`, ...k.split('|').map((x, i) => (i >= 4 ? Number(x) : x)), n);
      for (const [k, n] of a) db.run(`INSERT INTO aq_areas (dia, pagina, area, n) VALUES (?, ?, ?, ?)
        ON CONFLICT(dia, pagina, area) DO UPDATE SET n = n + excluded.n`, ...k.split('|'), n);
      for (const [k, n] of c) { const [dia, tipo, ...resto] = k.split('|'); db.run(`INSERT INTO aq_contagem (dia, tipo, chave, n) VALUES (?, ?, ?, ?)
        ON CONFLICT(dia, tipo, chave) DO UPDATE SET n = n + excluded.n`, dia, tipo, resto.join('|'), n); }
      for (const [k, n] of v) db.run(`INSERT INTO aq_visitas (dia, pagina, aparelho, n) VALUES (?, ?, ?, ?)
        ON CONFLICT(dia, pagina, aparelho) DO UPDATE SET n = n + excluded.n`, ...k.split('|'), n);
    });
  } catch (err) { console.error('[ÁREA QUENTE]', err.message); }
}

const inteiro = (v, max) => { const n = Math.floor(Number(v)); return Number.isFinite(n) && n >= 0 && n <= max ? n : null; };
const limparArea = v => String(v || '').replace(/[\u0000-\u001f|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);

// Lote enviado pela página (public/js/area-quente.js): { p, d: 'celular'|'computador', nova, mov: [[x,y,n]], cli: [[x,y]], areas: {nome: n} }
function receber(b = {}) {
  const pagina = paginaDe(b.p);
  if (!pagina) return { ok: false };
  const aparelho = b.d === 'celular' ? 'celular' : 'computador';
  const dia = hoje();
  if (b.nova) somar(visitas, `${dia}|${pagina}|${aparelho}`);
  const lista = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);
  for (const m of lista(b.mov, 400)) {
    const x = inteiro(m?.[0], COLUNAS - 1), y = inteiro(m?.[1], MAX_LINHAS - 1), n = inteiro(m?.[2] ?? 1, 50);
    if (x !== null && y !== null && n) somar(pontos, `${dia}|${pagina}|${aparelho}|mov|${x}|${y}`, n);
  }
  for (const c of lista(b.cli, 100)) {
    const x = inteiro(c?.[0], COLUNAS - 1), y = inteiro(c?.[1], MAX_LINHAS - 1);
    if (x !== null && y !== null) somar(pontos, `${dia}|${pagina}|${aparelho}|clique|${x}|${y}`);
  }
  if (b.areas && typeof b.areas === 'object') {
    for (const [nome, n] of Object.entries(b.areas).slice(0, 50)) {
      const area = limparArea(nome), q = inteiro(n, 100);
      if (area && q) somar(areas, `${dia}|${pagina}|${area}`, q);
    }
  }
  agendar();
  return { ok: true };
}

// Clique num produto (ida à loja) e busca confirmada: contados por dia
function cliqueProduto(offerId) {
  const id = Number(offerId);
  if (!Number.isInteger(id) || id <= 0) return;
  somar(contagens, `${hoje()}|produto|${id}`);
  agendar();
}
function busca(termo) {
  const t = String(termo || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (t.length < 3 || /^https?:/.test(t) || t.includes('|')) return;
  somar(contagens, `${hoje()}|busca|${t}`);
  agendar();
}

// ── Painel ──────────────────────────────────────────────────────────────────
const desde = dias => new Date(Date.now() - 3 * 3600000 - (dias - 1) * 86400000).toISOString().slice(0, 10);
const diasValidos = d => [1, 7, 30, 60].includes(Number(d)) ? Number(d) : 7;

function mapa({ pagina = '/', aparelho = 'computador', tipo = 'mov', dias = 7 } = {}) {
  gravar(); // o painel vê também o último minuto
  const p = paginaDe(pagina) || '/';
  const a = aparelho === 'celular' ? 'celular' : 'computador';
  const t = tipo === 'clique' ? 'clique' : 'mov';
  const de = desde(diasValidos(dias));
  const pts = db.all(`SELECT x, y, SUM(n) AS n FROM aq_pontos WHERE pagina = ? AND aparelho = ? AND tipo = ? AND dia >= ? GROUP BY x, y`, p, a, t, de);
  const visitasPeriodo = db.get(`SELECT COALESCE(SUM(n), 0) AS n FROM aq_visitas WHERE pagina = ? AND aparelho = ? AND dia >= ?`, p, a, de).n;
  return { pagina: p, aparelho: a, tipo: t, colunas: COLUNAS, linha_px: LINHA_PX, pontos: pts.map(r => [r.x, r.y, r.n]), visitas: visitasPeriodo,
    total: pts.reduce((s, r) => s + r.n, 0) };
}

function resumo({ dias = 7, pagina = '' } = {}) {
  gravar();
  const de = desde(diasValidos(dias));
  const p = pagina ? paginaDe(pagina) : null;
  const areasTop = db.all(`SELECT area, pagina, SUM(n) AS n FROM aq_areas WHERE dia >= ? ${p ? 'AND pagina = ?' : ''} GROUP BY area, pagina ORDER BY n DESC LIMIT 30`, ...(p ? [de, p] : [de]));
  const paginas = db.all(`SELECT pagina, aparelho, SUM(n) AS n FROM aq_visitas WHERE dia >= ? GROUP BY pagina, aparelho ORDER BY n DESC`, de);
  const produtos = db.all(`SELECT c.chave AS id, SUM(c.n) AS cliques, o.produto, o.preco_atual, o.desconto_pct, o.plataforma, o.imagem, o.original_url
    FROM aq_contagem c LEFT JOIN offers o ON o.id = CAST(c.chave AS INTEGER)
    WHERE c.tipo = 'produto' AND c.dia >= ? GROUP BY c.chave ORDER BY cliques DESC LIMIT 30`, de)
    .filter(r => r.produto).map(r => ({ ...r, id: Number(r.id), no_ar: require('./offers').isActive(Number(r.id)) }));
  const buscas = db.all(`SELECT chave AS termo, SUM(n) AS vezes FROM aq_contagem WHERE tipo = 'busca' AND dia >= ? GROUP BY chave ORDER BY vezes DESC LIMIT 30`, de);
  return { dias: diasValidos(dias), paginas, areas: areasTop, produtos, buscas, prioridade: prioridadeMineracao(),
    nomes_paginas: PAGINAS };
}

// ── Prioridade de mineração ─────────────────────────────────────────────────
// Termo de um produto clicado: as primeiras palavras que importam do nome ("Air Fryer Mondial 4L Preta" → "air fryer mondial")
const VAZIAS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'com', 'para', 'por', 'em', 'a', 'o', 'as', 'os', 'kit', 'novo', 'nova', 'original', 'oferta', 'promocao', 'super', 'mega']);
function termoDoProduto(nome) {
  const palavras = String(nome || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ')
    .split(/\s+/).filter(p => p.length >= 2 && !VAZIAS.has(p) && !/^\d+([a-z]{1,3})?$/.test(p));
  return palavras.slice(0, 3).join(' ');
}

// Até `qtd` termos: mais procurados (últimos 3 dias) e produtos mais clicados, alternando, sem repetir
function prioridadeMineracao(qtd = Number(require('./settings').get('aq_prioridade_qtd')) || 15) {
  const max = Math.min(Math.max(qtd, 0), 40);
  if (!max) return [];
  const de = desde(3);
  const buscas = db.all(`SELECT chave AS termo, SUM(n) AS n FROM aq_contagem WHERE tipo = 'busca' AND dia >= ? GROUP BY chave HAVING n >= 2 ORDER BY n DESC LIMIT 60`, de)
    .map(r => ({ termo: r.termo, motivo: `procurado ${r.n}x`, n: r.n }));
  const clicados = db.all(`SELECT o.produto, SUM(c.n) AS n FROM aq_contagem c JOIN offers o ON o.id = CAST(c.chave AS INTEGER)
    WHERE c.tipo = 'produto' AND c.dia >= ? GROUP BY c.chave HAVING n >= 2 ORDER BY n DESC LIMIT 60`, de)
    .map(r => ({ termo: termoDoProduto(r.produto), motivo: `produto clicado ${r.n}x`, n: r.n })).filter(r => r.termo.split(' ').length >= 2);
  const out = [], vistos = new Set();
  for (let i = 0; out.length < max && (i < buscas.length || i < clicados.length); i++) {
    for (const r of [buscas[i], clicados[i]]) {
      if (r && !vistos.has(r.termo) && out.length < max) { vistos.add(r.termo); out.push(r); }
    }
  }
  return out;
}

function limpar() {
  const limite = desde(DIAS_GUARDADOS);
  for (const t of ['aq_pontos', 'aq_areas', 'aq_contagem', 'aq_visitas']) db.run(`DELETE FROM ${t} WHERE dia < ?`, limite);
}
setInterval(limpar, 24 * 3600000).unref();

module.exports = { receber, cliqueProduto, busca, mapa, resumo, prioridadeMineracao, termoDoProduto, paginaDe, limpar, gravar, PAGINAS, COLUNAS, LINHA_PX };
