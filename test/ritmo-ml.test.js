// Quadro "Ritmo do Mercado Livre" e aviso de queda no sino
const os = require('os'), fs = require('fs'), path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ofertou-ritmo-'));
process.env.DISABLE_MINER = '1';
process.env.DISABLE_AGENDA = '1';
const db = require('../src/db');
const settings = require('../src/settings');
const ritmo = require('../src/ritmo-ml');
const chrome = require('../src/mineracao-ml-chrome');
const ml = require('../src/stores').getStore('mercadolivre');
require('../src/ganhos');

const MIN = 60000, HORA = 60 * MIN;
const T = Math.floor(Date.now() / ritmo.BLOCO_MS) * ritmo.BLOCO_MS + 5 * MIN; // meio de um bloco
const ANTES = T - 48 * HORA; // site ligado há dois dias
const limpar = () => { db.run('DELETE FROM ml_ritmo'); db.run('DELETE FROM admin_notificacoes'); };
const ultima = ms => settings.set('ml_chrome_estado', JSON.stringify({ ultima: new Date(ms).toISOString() }));
// porMin buscas por minuto nos últimos tantos minutos
function buscas(minutos, porMin, vistas = 30) {
  for (let m = minutos; m >= 1; m--) for (let i = 0; i < porMin; i++) ritmo.anotar({ vistas, entraram: 5 }, T - m * MIN);
  ultima(T - MIN);
}
const abertas = () => db.all("SELECT titulo, texto FROM admin_notificacoes WHERE tipo = 'ml-chrome' AND lida = 0");

test('ritmo normal não avisa; fraco, vazio e parado avisam uma vez, e o aviso some quando volta', () => {
  limpar(); buscas(90, 3); chrome.vigiar(T, ANTES);
  assert.equal(abertas().length, 0);
  limpar(); buscas(90, 1); chrome.vigiar(T, ANTES); chrome.vigiar(T, ANTES);
  assert.equal(abertas().length, 1);
  assert.match(abertas()[0].titulo, /devagar/);
  db.run('DELETE FROM ml_ritmo'); buscas(90, 4); chrome.vigiar(T, ANTES);
  assert.equal(abertas().length, 0, 'voltou ao normal: some');
  limpar(); buscas(90, 4, 0); chrome.vigiar(T, ANTES);
  assert.match(abertas()[0].titulo, /sem ofertas/);
  limpar(); ultima(T - 40 * MIN); chrome.vigiar(T, ANTES);
  assert.match(abertas()[0].texto, /40 minutos/);
});

test('site que acabou de ligar ou extensão que acabou de começar: mede antes de avisar', () => {
  limpar(); ultima(T - 5 * HORA); chrome.vigiar(T, T - 10 * MIN);
  assert.equal(abertas().length, 0, 'o site estava desligado');
  limpar(); buscas(12, 1); chrome.vigiar(T, ANTES);
  assert.equal(abertas().length, 0);
  settings.set('ml_chrome_estado', '{}'); chrome.vigiar(T, ANTES);
  assert.equal(abertas().length, 0, 'quem nunca usou a extensão não recebe aviso');
});

test('quadro: 24 horas em Brasília, hora sem medição fica vazia e a soma da última hora confere', () => {
  limpar(); buscas(50, 2);
  const p = ritmo.painel({ ultima: T - MIN, agoraMs: T, desde: ANTES });
  assert.equal(p.horas.length, 24);
  assert.equal(p.horas.at(-1).hora, new Date(T - 3 * HORA).getUTCHours());
  assert.equal(p.horas[0].entraram, null);
  assert.equal(p.ultima_hora.buscas, 100);
  assert.equal(p.ultima_hora.entraram, 500);
  assert.equal(p.esperadas_hora, 240);
  assert.equal(p.situacao, 'normal');
});

test('só conta como "entrou" a oferta que não estava no site', () => {
  limpar();
  const original = ml.parseHtml;
  ml.parseHtml = () => [1, 2].map(n => ({ store_product_id: 'MLB500000000' + n, produto: 'Panela ' + n, preco_atual: 50, preco_anterior: 100, original_url: 'https://produto.mercadolivre.com.br/MLB-500000000' + n }));
  const total = () => db.get('SELECT SUM(entraram) e, SUM(vistas) v FROM ml_ritmo');
  try {
    chrome.receber({ query: 'panela', html: '<poly-card>' });
    assert.deepEqual({ ...total() }, { e: 2, v: 2 });
    chrome.receber({ query: 'panela', html: '<poly-card>' });
    assert.deepEqual({ ...total() }, { e: 2, v: 4 });
    db.run("UPDATE offers SET last_seen_at = datetime('now', '-30 hours') WHERE store_product_id = 'MLB5000000001'");
    chrome.receber({ query: 'panela', html: '<poly-card>' });
    assert.equal(total().e, 3, 'tinha saído do site e voltou');
  } finally { ml.parseHtml = original; }
  ritmo.fotografar();
  assert.equal(ritmo.painel({ ultima: Date.now() }).no_ar, 2);
});
