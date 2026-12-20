// Segurança dos grupos do WhatsApp
const fs = require('fs'), os = require('os'), path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ofertou-seg-grupos-'));
process.env.DISABLE_MINER = '1';
process.env.DISABLE_AGENDA = '1';
const settings = require('../src/settings');
const protecao = require('../src/protecao');

function pedir(caminho, ip) {
  const req = { ip, path: caminho.split('?')[0], originalUrl: caminho, headers: {}, get: () => '', secure: true };
  let status = 200, passou = false;
  const res = { setHeader() {}, status(s) { status = s; return res; }, type() { return res; }, send() { return res; }, json() { return res; } };
  protecao.middleware(req, res, () => { passou = true; });
  return passou ? 200 : status;
}

test('quem abre o link de entrar sem parar é freado e depois bloqueado', () => {
  protecao._paraTestes();
  const ip = '203.0.113.9';
  const respostas = [];
  for (let i = 0; i < 70; i++) respostas.push(pedir('/grupo/entrar?g=2', ip));
  assert.equal(respostas.slice(0, 60).every(s => s === 200), true);
  assert.equal(respostas.at(-1), 429);
  assert.equal(pedir('/grupo/foto/2.jpg', ip), 429, 'a foto conta junto');
  assert.equal(pedir('/grupo', ip), 200, 'a página da lista continua abrindo');
  for (let i = 0; i < 250; i++) pedir('/grupo/entrar?g=2', ip);
  assert.ok(protecao.estaBloqueado(ip));
  assert.equal(pedir('/grupo/entrar?g=2', '203.0.113.10'), 200, 'outra pessoa não é afetada');
  protecao._paraTestes();
});

test('o painel só grava valores válidos nos grupos de divulgação e não recebe os convites', () => {
  settings.updateFromAdmin({ grupos_auto_ativo: 'talvez', grupos_auto_limite: '999999', grupos_auto_nome: '🛒 Ofertou!\u0000\n' + 'x'.repeat(200), grupos_auto_estado: '{"convites":{}}' });
  assert.equal(settings.get('grupos_auto_ativo'), '1');
  assert.equal(settings.get('grupos_auto_limite'), '1000');
  assert.ok(!/[\u0000-\u001f]/.test(settings.get('grupos_auto_nome')));
  assert.ok(settings.get('grupos_auto_nome').length <= 90);
  assert.notEqual(settings.get('grupos_auto_estado'), '{"convites":{}}', 'estado interno não muda pelo painel');
  settings.set('grupos_auto_estado', '{"convites":{"x":{"link":"https://chat.whatsapp.com/segredo"}}}');
  assert.ok(!('grupos_auto_estado' in settings.getForAdmin()));
  assert.ok(!JSON.stringify(settings.getPublic()).includes('segredo'));
});

