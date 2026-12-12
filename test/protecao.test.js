// Proteção contra invasão: cofre das chaves, armadilha de robôs, robots.txt sem mapa, senhas, login do admin e
// assinatura dos avisos do Mercado Pago.
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const test = require('node:test');
const assert = require('node:assert/strict');

const PASTA = fs.mkdtempSync(path.join(os.tmpdir(), 'ofertou-protecao-'));
process.env.DATA_DIR = PASTA;
process.env.DISABLE_MINER = '1';
process.env.DISABLE_AGENDA = '1';

const db = require('../src/db');
assert.ok(db.DB_PATH.startsWith(PASTA), 'os testes só rodam no banco temporário');
const cofre = require('../src/cofre');
const settings = require('../src/settings');
const auth = require('../src/auth');
const protecao = require('../src/protecao');
require('../src/ganhos'); // cria a tabela dos avisos do painel

test('cofre: cifra, abre e recusa valor adulterado', () => {
  const c = cofre.cifrar('APP_USR-123-segredo');
  assert.ok(c.startsWith('cofre:v1:'));
  assert.notEqual(c, cofre.cifrar('APP_USR-123-segredo'), 'cada cifra usa um iv novo');
  assert.equal(cofre.abrir(c), 'APP_USR-123-segredo');
  assert.equal(cofre.abrir('valor antigo sem cifra'), 'valor antigo sem cifra');
  const adulterado = c.slice(0, -4) + (c.endsWith('AAAA') ? 'BBBB' : 'AAAA');
  assert.equal(cofre.abrir(adulterado), '');
  assert.equal(cofre.cifrar(''), '');
});

test('chaves do painel ficam cifradas no banco e abertas para o site', () => {
  settings.set('mp_access_token', 'APP_USR-token-de-teste');
  const cru = db.get(`SELECT value FROM settings WHERE key = 'mp_access_token'`).value;
  assert.ok(cofre.cifrado(cru), 'no banco o token não aparece');
  assert.ok(!cru.includes('APP_USR'));
  assert.equal(settings.get('mp_access_token'), 'APP_USR-token-de-teste');
  assert.equal(settings.getAll().mp_access_token, 'APP_USR-token-de-teste');
  assert.equal(settings.getForAdmin().mp_access_token, undefined, 'o painel só sabe que está configurado');
  assert.equal(settings.getForAdmin().mp_access_token_set, true);
  settings.set('site_url', 'https://exemplo.com.br');
  assert.equal(db.get(`SELECT value FROM settings WHERE key = 'site_url'`).value, 'https://exemplo.com.br', 'o que não é segredo fica normal');
});

test('chaves dos clientes da ferramenta também ficam cifradas', () => {
  const clientes = require('../src/clientes');
  db.run(`INSERT INTO clientes (email, nome, senha_hash, status, validade) VALUES ('c@ex.com', 'C', 'x', 'ativo', datetime('now', '+30 days'))`);
  const id = db.get(`SELECT id FROM clientes WHERE email = 'c@ex.com'`).id;
  clientes.salvarConfig(id, { telegram_bot_token: '123:segredo-do-bot' });
  const cru = db.get(`SELECT value FROM cliente_config WHERE cliente_id = ? AND key = 'telegram_bot_token'`, id).value;
  assert.ok(cofre.cifrado(cru));
  assert.equal(clientes.config(id).telegram_bot_token, '123:segredo-do-bot');
});

// Pedido e resposta falsos para o middleware
function chamar(caminho, ip = '203.0.113.9') {
  const headers = {};
  let status = 200, corpo = null, seguiu = false;
  const req = { ip, path: caminho.split('?')[0], originalUrl: caminho, method: 'GET', secure: true, headers: {}, socket: {} };
  const res = {
    setHeader: (k, v) => { headers[k.toLowerCase()] = v; },
    status(s) { status = s; return this; }, type() { return this; },
    send(b) { corpo = b; return this; }, json(b) { corpo = b; return this; },
  };
  protecao.middleware(req, res, () => { seguiu = true; });
  return { status, corpo, seguiu, headers };
}

test('robô que procura arquivos de invasão é bloqueado por 24 h', () => {
  protecao._paraTestes();
  assert.equal(chamar('/').seguiu, true);
  assert.equal(chamar('/.env').status, 404);
  assert.equal(chamar('/wp-admin/install.php').status, 404);
  assert.equal(chamar('/').seguiu, true, 'dois toques ainda não bloqueiam (pode ser engano)');
  assert.equal(chamar('/.git/config').status, 404);
  const r = chamar('/');
  assert.equal(r.status, 403, 'no terceiro toque o IP fica bloqueado');
  assert.equal(chamar('/', '198.51.100.7').seguiu, true, 'outro IP continua entrando');
  assert.ok(db.get(`SELECT 1 FROM admin_notificacoes WHERE tipo = 'seguranca'`), 'o admin é avisado');
});

test('ataques escritos no endereço são recusados; endereços normais passam', () => {
  protecao._paraTestes();
  assert.equal(chamar('/api/offers?q=1%20union%20select%20senha%20from%20users').status, 404);
  assert.equal(chamar('/img/../../etc/passwd').status, 404);
  assert.equal(chamar('/api/offers?q=%3Cscript%3Ealert(1)%3C/script%3E').status, 404);
  for (const ok of ['/', '/ofertas/celulares', '/api/offers?q=air%20fryer', '/oferta/123', '/conta', '/admin', '/js/site.js?v=1']) {
    assert.equal(chamar(ok, '192.0.2.50').seguiu, true, ok);
  }
});

test('cabeçalhos: áreas privadas com noindex e painel sem cache', () => {
  protecao._paraTestes();
  const admin = chamar('/admin', '192.0.2.60');
  assert.equal(admin.headers['x-robots-tag'], 'noindex, nofollow');
  assert.equal(admin.headers['cache-control'], 'no-store');
  assert.match(admin.headers['strict-transport-security'], /max-age=31536000/);
  assert.equal(admin.headers['x-content-type-options'], 'nosniff');
  assert.equal(chamar('/ofertas/celulares', '192.0.2.60').headers['x-robots-tag'], undefined, 'as categorias continuam no Google');
});

test('APIs: quem passa do limite por minuto é freado', () => {
  protecao._paraTestes();
  let ultimo;
  for (let i = 0; i < 601; i++) ultimo = chamar('/api/offers', '192.0.2.70');
  assert.equal(ultimo.status, 429);
  assert.equal(chamar('/ofertas/celulares', '192.0.2.70').seguiu, true, 'as páginas continuam abrindo');
});

test('robots.txt não lista o painel nem as APIs', () => {
  const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const bloco = server.slice(server.indexOf("app.get('/robots.txt'"), server.indexOf("app.get('/sitemap.xml'"));
  for (const p of ['/admin', '/api/', '/central', '/cliente', '/equipe', '/trabalho']) assert.ok(!bloco.includes(`'${p}'`), p);
});

test('senha gigante nem é conferida; login do admin trava ataque espalhado', async () => {
  const hash = auth.hashPassword('Senha$Forte123');
  assert.equal(auth.verifyPassword('Senha$Forte123', hash), true);
  assert.equal(auth.verifyPassword('a'.repeat(201), hash), false);
  assert.equal(auth.verifyPassword(['Senha$Forte123'], hash), false, 'só texto');
  settings.set('admin_password_hash', hash);
  auth._paraTestes();
  // 30 senhas erradas de IPs diferentes (cada IP abaixo do próprio limite)
  for (let i = 0; i < 30; i++) {
    const r = await auth.entrarAdmin({ ip: `10.0.${Math.floor(i / 4)}.${i}`, headers: {} }, 'errada', null);
    assert.equal(r.status, 401);
  }
  const travado = await auth.entrarAdmin({ ip: '10.9.9.9', headers: {} }, 'Senha$Forte123', null);
  assert.equal(travado.status, 429, 'depois do ataque o login fica travado um tempo');
  auth._paraTestes();
  const ok = await auth.entrarAdmin({ ip: '10.9.9.9', headers: {} }, 'Senha$Forte123', null);
  assert.equal(ok.ok, true);
  assert.ok(db.get(`SELECT 1 FROM admin_notificacoes WHERE chave LIKE 'login-ataque-%'`), 'o admin é avisado do ataque');
});

test('pedido pela Cloudflare não conta como "no próprio computador"', () => {
  const local = { socket: { remoteAddress: '127.0.0.1' }, headers: {} };
  assert.equal(auth.isLocalRequest(local), true);
  assert.equal(auth.isLocalRequest({ ...local, headers: { 'cf-connecting-ip': '1.2.3.4' } }), false);
  assert.equal(auth.isLocalRequest({ ...local, headers: { 'x-forwarded-for': '1.2.3.4' } }), false);
});

test('aviso do Mercado Pago: com a assinatura secreta, aviso falso é recusado', () => {
  const pagamentos = require('../src/pagamentos');
  settings.set('mp_webhook_secret', '');
  assert.equal(pagamentos.assinaturaConfere({}, { 'data.id': '123' }, {}), true, 'sem assinatura configurada: aceita (o pagamento é conferido na API)');
  settings.set('mp_webhook_secret', 'segredo-do-webhook');
  assert.ok(cofre.cifrado(db.get(`SELECT value FROM settings WHERE key = 'mp_webhook_secret'`).value));
  const ts = String(Math.floor(Date.now() / 1000));
  const v1 = crypto.createHmac('sha256', 'segredo-do-webhook').update(`id:123;request-id:abc;ts:${ts};`).digest('hex');
  assert.equal(pagamentos.assinaturaConfere({ 'x-signature': `ts=${ts},v1=${v1}`, 'x-request-id': 'abc' }, { 'data.id': '123' }, {}), true);
  assert.equal(pagamentos.assinaturaConfere({ 'x-signature': `ts=${ts},v1=${v1}`, 'x-request-id': 'abc' }, { 'data.id': '999' }, {}), false, 'outro pagamento');
  assert.equal(pagamentos.assinaturaConfere({}, { 'data.id': '123' }, {}), false, 'sem assinatura');
  const velho = String(Math.floor(Date.now() / 1000) - 3600);
  const v1v = crypto.createHmac('sha256', 'segredo-do-webhook').update(`id:123;request-id:abc;ts:${velho};`).digest('hex');
  assert.equal(pagamentos.assinaturaConfere({ 'x-signature': `ts=${velho},v1=${v1v}`, 'x-request-id': 'abc' }, { 'data.id': '123' }, {}), false, 'aviso velho');
});
