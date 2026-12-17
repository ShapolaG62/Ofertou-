// Rastreio de preços (Painel → Mineração → Rastreio de preços): confere, sem parar, as ofertas que estão no site
// direto na loja, uma por vez em cada loja, começando pelas que estão há mais tempo sem conferir.
//  • preço mudou e ainda tem desconto → o site mostra o preço novo (e guarda no histórico);
//  • desconto acabou, ficou pequeno ou o produto saiu da loja → a oferta sai do site na hora;
//  • não deu para ler (bloqueio, erro) → não mexe; depois de várias falhas seguidas a loja descansa 30 minutos.
// Lojas sem leitura de um produto só (AliExpress, TikTok Shop) continuam dependendo da mineração.
const db = require('./db');
const settings = require('./settings');
const offers = require('./offers');
const { lerNaLoja, LOJAS_COM_LEITURA } = require('./ler-na-loja');

db.db.exec(`CREATE TABLE IF NOT EXISTS rastreio_dia (
  dia TEXT NOT NULL, loja TEXT NOT NULL,
  conferidas INTEGER NOT NULL DEFAULT 0, iguais INTEGER NOT NULL DEFAULT 0, mudaram INTEGER NOT NULL DEFAULT 0,
  retiradas INTEGER NOT NULL DEFAULT 0, falhas INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (dia, loja)
)`);

// Pausa entre uma leitura e outra em cada loja: APIs oficiais vão mais rápido; páginas de produto, devagar (evita bloqueio)
const PAUSA_MS = { mercadolivre: 800, shopee: 1500, kabum: 2000, magalu: 5000, amazon: 7000 };
const RECONFERIR_HORAS = 3;     // oferta conferida há menos que isso fica para depois
const FALHAS_PARA_DESCANSAR = 8;
const DESCANSO_MS = 30 * 60000;
const LIMITE_MS = 20000;
const TOLERANCIA = 0.01;        // diferença de até 1% é arredondamento

const hoje = () => new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 10);
const espera = ms => new Promise(r => { const t = setTimeout(r, ms); t.unref?.(); });
const log = m => console.log(`[RASTREIO] ${m}`);
const ESTADO = {}; // por loja: { falhasSeguidas, descansaAte, ultima, rodando }
let ligado = false, mudouAlgo = false;

function contar(loja, campo) {
  db.run(`INSERT INTO rastreio_dia (dia, loja, conferidas, ${campo}) VALUES (?, ?, 1, 1)
    ON CONFLICT(dia, loja) DO UPDATE SET conferidas = conferidas + 1, ${campo} = ${campo} + 1`, hoje(), loja);
}

// Próxima oferta da loja: está no site e é a que está há mais tempo sem conferir (nunca conferida primeiro: NULL vem antes).
// A ordem é a do índice idx_offers_fila (src/db.js): mudar uma sem a outra volta a travar o site.
function proxima(loja) {
  const horas = settings.getNumber('offer_max_age_hours', 24);
  return db.get(`SELECT * FROM offers WHERE store_id = ? AND fonte = 'auto' AND oculto = 0
      AND last_seen_at >= datetime('now', ?)
      AND (conferido_em IS NULL OR conferido_em < datetime('now', ?))
    ORDER BY conferido_em, link_clicks DESC LIMIT 1`, loja, `-${horas} hours`, `-${RECONFERIR_HORAS} hours`);
}

const comLimite = p => { let t; return Promise.race([p, new Promise(r => { t = setTimeout(() => r(null), LIMITE_MS); })]).finally(() => clearTimeout(t)); };

// Confere uma oferta. Resposta: 'igual' | 'mudou' | 'retirada' | 'falha'
async function conferir(o, s = settings.getAll()) {
  const { getStore } = require('./stores');
  const store = getStore(o.store_id);
  let r = null;
  try { r = store ? await comLimite(lerNaLoja(store, o.original_url, o.store_product_id)) : null; } catch (err) { log(`${o.store_id} ${o.id}: ${err.message}`); r = null; }
  if (!r) {
    db.run(`UPDATE offers SET conferido_em = datetime('now', '-${RECONFERIR_HORAS - 1} hours') WHERE id = ?`, o.id); // tenta de novo em ~1 h
    return 'falha';
  }
  if (r.disponivel === false || !r.deal) { offers.retirar(o.id); return 'retirada'; }
  const d = r.deal;
  const preco = Number(d.preco_atual);
  if (!(preco > 0)) { db.run(`UPDATE offers SET conferido_em = datetime('now') WHERE id = ?`, o.id); return 'falha'; }
  // Grava pelo mesmo caminho da mineração (preço, preço riscado, cupom, histórico). Sem desconto suficiente,
  // saveDeal já retira a oferta do site; se a leitura não trouxe preço riscado, retira aqui.
  const id = offers.saveDeal(store, { ...d, store_product_id: o.store_product_id, original_url: d.original_url || o.original_url, produto: d.produto || o.produto }, { settings: s, manterCupom: true });
  if (!id) { offers.retirar(o.id, preco); return 'retirada'; }
  const antes = Number(o.preco_atual);
  return Math.abs(preco - antes) / antes <= TOLERANCIA ? 'igual' : 'mudou';
}

async function loopLoja(loja) {
  const st = ESTADO[loja] = ESTADO[loja] || { falhasSeguidas: 0, descansaAte: 0, ultima: null, rodando: true };
  while (ligado) {
    if (settings.get('rastreio_ativo') === '0') { await espera(60000); continue; }
    if (Date.now() < st.descansaAte) { await espera(60000); continue; }
    const o = proxima(loja);
    if (!o) { await espera(5 * 60000); continue; } // tudo conferido: espera aparecerem ofertas novas
    const resultado = await conferir(o);
    st.ultima = new Date().toISOString();
    contar(loja, { igual: 'iguais', mudou: 'mudaram', retirada: 'retiradas', falha: 'falhas' }[resultado]);
    if (resultado === 'mudou' || resultado === 'retirada') mudouAlgo = true;
    // Trava: se quase tudo que a loja confere sai do site, a leitura da loja provavelmente quebrou (mudaram a página).
    // Para de retirar dessa loja por 6 horas e avisa no painel, em vez de apagar ofertas boas.
    st.ultimas = [...(st.ultimas || []), resultado].slice(-40);
    if (st.ultimas.length >= 40 && st.ultimas.filter(r => r === 'retirada').length >= 36) {
      st.descansaAte = Date.now() + 6 * 3600000; st.ultimas = [];
      log(`${loja}: 36 de 40 conferidas saíram do site, pausa 6 horas (a leitura da loja pode ter mudado)`);
      try {
        db.run(`INSERT OR IGNORE INTO admin_notificacoes (tipo, chave, titulo, texto, link) VALUES ('mineracao', ?, ?, ?, '/admin#mining')`,
          `rastreio-trava-${loja}-${hoje()}`, 'Rastreio de preços pausado numa loja', `Na ${loja}, quase todas as ofertas conferidas pareciam fora da promoção. O rastreio dessa loja parou por 6 horas para não tirar ofertas boas do site.`);
      } catch { /* sem a tabela de avisos */ }
    }
    if (resultado === 'falha') {
      if (++st.falhasSeguidas >= FALHAS_PARA_DESCANSAR) {
        st.descansaAte = Date.now() + DESCANSO_MS; st.falhasSeguidas = 0;
        log(`${loja}: ${FALHAS_PARA_DESCANSAR} leituras sem resposta seguidas, descansa 30 minutos`);
      }
    } else st.falhasSeguidas = 0;
    await espera(PAUSA_MS[loja] || 5000);
  }
  st.rodando = false;
}

function iniciar() {
  if (ligado) return;
  ligado = true;
  for (const loja of LOJAS_COM_LEITURA) loopLoja(loja).catch(err => log(`${loja} parou: ${err.message}`));
  // O que mudou aparece nas buscas e na vitrine do site em até 5 minutos
  setInterval(() => {
    if (!mudouAlgo) return;
    mudouAlgo = false;
    try { require('./busca-ofertas').atualizar({ semPressa: true }).catch(() => {}); } catch { /* sem cache */ }
  }, 5 * 60000).unref();
  log('ligado');
}
function parar() { ligado = false; }

// Painel: o que o rastreio fez hoje e nos últimos 7 dias, por loja, e quanto do site já está conferido
function painel() {
  const horas = settings.getNumber('offer_max_age_hours', 24);
  const { getStore } = require('./stores');
  const lojas = LOJAS_COM_LEITURA.map(id => {
    const h = db.get('SELECT conferidas, iguais, mudaram, retiradas, falhas FROM rastreio_dia WHERE dia = ? AND loja = ?', hoje(), id) || {};
    const no_ar = db.get(`SELECT COUNT(*) AS n, SUM(conferido_em >= datetime('now', '-24 hours')) AS ok FROM offers
      WHERE store_id = ? AND fonte = 'auto' AND oculto = 0 AND last_seen_at >= datetime('now', ?)`, id, `-${horas} hours`);
    const st = ESTADO[id] || {};
    return { id, nome: getStore(id)?.name || id, conferidas: h.conferidas || 0, iguais: h.iguais || 0, mudaram: h.mudaram || 0,
      retiradas: h.retiradas || 0, falhas: h.falhas || 0, no_ar: no_ar.n || 0, conferidas_24h: no_ar.ok || 0,
      ultima: st.ultima || null, descansando: Date.now() < (st.descansaAte || 0) };
  });
  const semana = db.get(`SELECT COALESCE(SUM(conferidas), 0) AS conferidas, COALESCE(SUM(mudaram), 0) AS mudaram, COALESCE(SUM(retiradas), 0) AS retiradas
    FROM rastreio_dia WHERE dia >= ?`, new Date(Date.now() - 3 * 3600000 - 6 * 86400000).toISOString().slice(0, 10));
  return { ativo: settings.get('rastreio_ativo') !== '0', rodando: ligado, lojas, semana };
}

setInterval(() => db.run('DELETE FROM rastreio_dia WHERE dia < ?', new Date(Date.now() - 60 * 86400000).toISOString().slice(0, 10)), 24 * 3600000).unref();

module.exports = { iniciar, parar, conferir, proxima, painel, LOJAS_COM_LEITURA };
