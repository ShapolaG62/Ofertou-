// Ritmo do Mercado Livre: quantas buscas a extensão trouxe e quantas ofertas entraram, em blocos de 10 minutos.
// Alimenta o quadro "Ritmo do Mercado Livre" (Painel → Mineração) e o aviso de queda no sino.
const db = require('./db');
const settings = require('./settings');

db.db.exec(`CREATE TABLE IF NOT EXISTS ml_ritmo (
  bloco INTEGER PRIMARY KEY,             -- horário (ms) dividido por 10 minutos
  buscas INTEGER NOT NULL DEFAULT 0,
  vistas INTEGER NOT NULL DEFAULT 0,     -- ofertas com desconto lidas nas buscas
  entraram INTEGER NOT NULL DEFAULT 0,   -- ofertas que não estavam no site e passaram a estar
  no_ar INTEGER                          -- total do Mercado Livre no site naquele momento
)`);

const BLOCO_MS = 10 * 60000, POR_HORA = 6;
const HORAS_NO_QUADRO = 24;
const JANELA_MS = 30 * 60000;   // o aviso olha os últimos 30 minutos
const FRACO = 0.3;              // menos de 30% das buscas esperadas = ritmo fraco
const INICIO = Date.now();
const blocoDe = ms => Math.floor(ms / BLOCO_MS);
const porMinuto = () => Math.min(Math.max(parseInt(settings.get('ml_chrome_termos_por_minuto') ?? '4', 10) || 0, 0), 10);

function anotar({ vistas = 0, entraram = 0 }, agoraMs = Date.now()) {
  db.run(`INSERT INTO ml_ritmo (bloco, buscas, vistas, entraram) VALUES (?, 1, ?, ?)
    ON CONFLICT (bloco) DO UPDATE SET buscas = buscas + 1, vistas = vistas + excluded.vistas, entraram = entraram + excluded.entraram`,
  blocoDe(agoraMs), vistas, entraram);
}

function contarNoAr() {
  return db.get(`SELECT COUNT(*) n FROM offers WHERE store_id = 'mercadolivre' AND fonte = 'auto' AND oculto = 0 AND last_seen_at >= datetime('now', ?)`,
    `-${settings.getNumber('offer_max_age_hours', 24)} hours`).n;
}

// Uma vez por bloco (chamado a cada minuto): guarda o total no site e apaga o que passou de 8 dias
function fotografar(agoraMs = Date.now()) {
  const b = blocoDe(agoraMs);
  if (db.get('SELECT 1 FROM ml_ritmo WHERE bloco = ? AND no_ar IS NOT NULL', b)) return;
  db.run('INSERT INTO ml_ritmo (bloco, no_ar) VALUES (?, ?) ON CONFLICT (bloco) DO UPDATE SET no_ar = excluded.no_ar', b, contarNoAr());
  db.run('DELETE FROM ml_ritmo WHERE bloco < ?', b - 8 * 24 * POR_HORA);
}

const soma = (de, ate) => db.get('SELECT COALESCE(SUM(buscas), 0) buscas, COALESCE(SUM(vistas), 0) vistas, COALESCE(SUM(entraram), 0) entraram FROM ml_ritmo WHERE bloco >= ? AND bloco < ?', de, ate);

// 'parado' | 'vazio' (busca abre sem ofertas) | 'fraco' | 'normal' | 'medindo' (ainda não há 30 minutos para julgar)
// ultima = quando chegou a última busca (ms). desde = quando o site ligou: com o site desligado não havia como receber.
function situacao({ ultima, agoraMs = Date.now(), desde = INICIO }) {
  if (agoraMs - Math.max(ultima || 0, desde) >= JANELA_MS) return 'parado';
  const fim = blocoDe(agoraMs), ini = fim - JANELA_MS / BLOCO_MS; // os 3 blocos completos antes do atual
  const primeiro = db.get('SELECT MIN(bloco) b FROM ml_ritmo WHERE buscas > 0').b;
  if (ini * BLOCO_MS < desde || primeiro === null || primeiro >= ini) return 'medindo';
  const r = soma(ini, fim);
  if (r.buscas && !r.vistas) return 'vazio';
  return r.buscas < porMinuto() * 30 * FRACO ? 'fraco' : 'normal';
}

// Para o quadro: 24 horas cheias de Brasília, terminando na atual (a hora sem medição vem com null)
function painel({ ultima, ligada = true, agoraMs = Date.now(), desde = INICIO } = {}) {
  const horaAtual = Math.floor(agoraMs / 3600000);
  const h0 = horaAtual - HORAS_NO_QUADRO + 1;
  const linhas = new Map(db.all(`SELECT bloco / ${POR_HORA} AS h, SUM(buscas) buscas, SUM(vistas) vistas, SUM(entraram) entraram FROM ml_ritmo WHERE bloco >= ? GROUP BY h`, h0 * POR_HORA).map(l => [l.h, l]));
  const horas = [];
  for (let h = h0; h <= horaAtual; h++) {
    const l = linhas.get(h);
    horas.push({ hora: (((h - 3) % 24) + 24) % 24, atual: h === horaAtual, buscas: l ? l.buscas : null, vistas: l ? l.vistas : null, entraram: l ? l.entraram : null });
  }
  const b = blocoDe(agoraMs);
  const ontem = db.get('SELECT no_ar FROM ml_ritmo WHERE bloco BETWEEN ? AND ? AND no_ar IS NOT NULL ORDER BY bloco LIMIT 1', b - 24 * POR_HORA, b - 24 * POR_HORA + 3);
  return { situacao: ligada ? situacao({ ultima, agoraMs, desde }) : 'desligado', no_ar: contarNoAr(), no_ar_ontem: ontem ? ontem.no_ar : null,
    ultima_hora: soma(b - POR_HORA + 1, b + 1), esperadas_hora: porMinuto() * 60, horas };
}

module.exports = { anotar, fotografar, situacao, painel, BLOCO_MS };
