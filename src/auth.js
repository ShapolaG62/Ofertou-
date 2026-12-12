// Login do painel administrativo: senha com hash (scrypt), sessão em cookie HttpOnly e limite de tentativas.
const crypto = require('crypto');
const db = require('./db');
const settings = require('./settings');

const COOKIE = 'gp_admin';
const SESSION_DAYS = 7; // expira após 7 dias sem usar o painel (renovado a cada uso)
const MIN_PASSWORD = 8;
const MAX_ATTEMPTS = 5;
const LOCK_MINUTES = 15;

const attempts = new Map(); // ip -> { count, until }

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt:${salt.toString('hex')}:${hash.toString('hex')}`;
}

const SENHA_MAX = 200; // senha maior que isso nem é conferida (o cálculo do hash de um texto enorme travaria o site)
function verifyPassword(password, stored) {
  if (typeof password !== 'string' || !password || password.length > SENHA_MAX) return false;
  const [scheme, saltHex, hashHex] = String(stored || '').split(':');
  if (scheme !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(String(password), Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

// Conta que não existe: confere uma senha falsa assim mesmo, para a resposta demorar igual (não revela quais e-mails existem)
const HASH_FALSO = hashPassword(crypto.randomBytes(16).toString('hex'));
const gastarTempo = senha => { verifyPassword(typeof senha === 'string' && senha ? senha : 'x', HASH_FALSO); return false; };

const hasPassword = () => Boolean(settings.get('admin_password_hash'));

function setPassword(password) {
  if (typeof password !== 'string') throw new Error('Informe a senha.');
  require('./senha').validar(password); // padrão de senha forte também no painel
  settings.set('admin_password_hash', hashPassword(password));
  db.run('DELETE FROM sessions'); // derruba sessões antigas
}

// Na primeira execução, a senha pode vir da variável de ambiente ADMIN_PASSWORD.
function initFromEnv() {
  if (!hasPassword() && process.env.ADMIN_PASSWORD) {
    setPassword(process.env.ADMIN_PASSWORD);
    console.log('[ADMIN] Senha do painel definida a partir de ADMIN_PASSWORD.');
  }
}

const tokenHash = token => crypto.createHash('sha256').update(token).digest('hex');

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function cookieFlags(req) {
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  return `Path=/; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}

// Na Vercel o site roda em várias cópias, cada uma com seu banco temporário: uma sessão gravada no banco
// não é reconhecida pelas outras. Lá a sessão do admin é um cookie assinado com uma chave derivada de
// ADMIN_PASSWORD (igual em todas as cópias; trocar a variável derruba as sessões).
let statelessKey;
function sessionKey() {
  if (!process.env.VERCEL || !process.env.ADMIN_PASSWORD) return null;
  statelessKey ||= crypto.scryptSync(process.env.ADMIN_PASSWORD, 'ofertas-do-gp:sessao-admin', 32);
  return statelessKey;
}
const sign = (key, data) => crypto.createHmac('sha256', key).update(data).digest('hex');

function validStatelessToken(token, key) {
  const [v, exp, sig] = String(token).split('.');
  if (v !== 'v1' || !/^\d+$/.test(exp || '') || !/^[a-f0-9]{64}$/.test(sig || '')) return false;
  if (Number(exp) < Date.now()) return false;
  return crypto.timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(sign(key, `v1.${exp}`), 'hex'));
}

function createSession(req, res) {
  try { require('./registro-acesso').gravar(req, 'admin', 'login'); } catch { /* registro opcional */ }
  const key = sessionKey();
  if (key) {
    const exp = Date.now() + SESSION_DAYS * 86400000;
    const token = `v1.${exp}.${sign(key, `v1.${exp}`)}`;
    res.setHeader('Set-Cookie', `${COOKIE}=${token}; Max-Age=${SESSION_DAYS * 86400}; ${cookieFlags(req)}`);
    return;
  }
  const token = crypto.randomBytes(32).toString('hex');
  db.run(
    `INSERT INTO sessions (token_hash, expires_at) VALUES (?, datetime('now', ?))`,
    tokenHash(token), `+${SESSION_DAYS} days`
  );
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; Max-Age=${SESSION_DAYS * 86400}; ${cookieFlags(req)}`);
}

function renovarSessao(req, res) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (!token) return;
  const key = sessionKey();
  if (key) { // Vercel: cookie assinado; renova quando falta menos de 29 dias
    const [, exp] = String(token).split('.');
    if (validStatelessToken(token, key) && Number(exp) < Date.now() + (SESSION_DAYS - 1) * 86400000) {
      const novoExp = Date.now() + SESSION_DAYS * 86400000;
      res.append('Set-Cookie', `${COOKIE}=v1.${novoExp}.${sign(key, `v1.${novoExp}`)}; Max-Age=${SESSION_DAYS * 86400}; ${cookieFlags(req)}`);
    }
    return;
  }
  const r = db.run(`UPDATE sessions SET expires_at = datetime('now', ?) WHERE token_hash = ?
                    AND expires_at > datetime('now') AND expires_at < datetime('now', ?)`,
  `+${SESSION_DAYS} days`, tokenHash(token), `+${SESSION_DAYS - 1} days`);
  if (r.changes) res.append('Set-Cookie', `${COOKIE}=${token}; Max-Age=${SESSION_DAYS * 86400}; ${cookieFlags(req)}`);
}

function destroySession(req, res) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (token) db.run('DELETE FROM sessions WHERE token_hash = ?', tokenHash(token));
  res.setHeader('Set-Cookie', `${COOKIE}=; Max-Age=0; ${cookieFlags(req)}`);
}

function isLoggedIn(req) {
  const token = parseCookies(req.headers.cookie)[COOKIE];
  if (!token) return false;
  const key = sessionKey();
  if (key) return validStatelessToken(token, key);
  return Boolean(db.get(
    `SELECT 1 FROM sessions WHERE token_hash = ? AND expires_at > datetime('now')`, tokenHash(token)
  ));
}

// Sem login de administrador, as APIs do painel respondem igual a um endereço que não existe (não revelam o painel)
const NAO_EXISTE = { error: 'Rota não encontrada.' };
function requireAdmin(req, res, next) {
  if (isLoggedIn(req)) return next();
  res.setHeader('Cache-Control', 'no-store');
  res.status(404).json(NAO_EXISTE);
}

// Bloqueia o IP por alguns minutos depois de várias senhas erradas.
function checkRateLimit(ip) {
  const a = attempts.get(ip);
  if (a && a.until && a.until > Date.now()) {
    return Math.ceil((a.until - Date.now()) / 60000);
  }
  return 0;
}

function registerFailure(ip) {
  const a = attempts.get(ip) || { count: 0 };
  a.count++;
  if (a.count >= MAX_ATTEMPTS) { a.until = Date.now() + LOCK_MINUTES * 60000; a.count = 0; }
  attempts.set(ip, a);
}

const clearFailures = ip => attempts.delete(ip);

// O cadastro inicial da senha só é aceito no próprio computador (sem proxy na frente).
function isLocalRequest(req) {
  const addr = req.socket.remoteAddress || '';
  const local = addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
  // Pedido que passou pela Cloudflare (ou por um túnel/proxy na mesma máquina) não é do próprio computador
  return local && !req.headers['x-forwarded-for'] && !req.headers['cf-connecting-ip'] && !req.headers['x-real-ip'] && !req.headers.forwarded;
}

// ── Login do administrador (painel e tela "Entrar" com o usuário admin) ─────────────────────────────────────────
// Além do bloqueio por IP: um ataque espalhado por muitos IPs também trava o login por um tempo (sem o login em duas
// etapas, a senha é a única barreira). Cada senha errada espera um pouco antes da resposta, e o admin é avisado de
// ataques e de login feito de um lugar novo.
const GERAL_MAX = 30, GERAL_JANELA_MS = 3600000, GERAL_TRAVA_MS = 15 * 60000;
let falhasGerais = [], travadoAte = 0;
function notificar(chave, titulo, texto) {
  try { db.run(`INSERT OR IGNORE INTO admin_notificacoes (chave, tipo, titulo, texto, link) VALUES (?, 'seguranca', ?, ?, '/admin#account')`, chave, titulo, texto); } catch { /* opcional */ }
}
function falhaGeral(ip) {
  const agora = Date.now();
  falhasGerais = falhasGerais.filter(t => agora - t < GERAL_JANELA_MS);
  falhasGerais.push(agora);
  const hora = new Date().toISOString().slice(0, 13);
  if (falhasGerais.length === 10) notificar(`login-ataque-${hora}`, 'Muitas senhas erradas no painel', `10 tentativas de entrar no painel com senha errada na última hora (a última do IP ${ip}). Se não foi você, ligue o login em duas etapas em Conta e senha.`);
  if (falhasGerais.length >= GERAL_MAX && !require('./admin2fa').ativo()) {
    travadoAte = agora + GERAL_TRAVA_MS;
    falhasGerais = [];
    notificar(`login-trava-${hora}`, 'Login do painel travado por 15 minutos', `${GERAL_MAX} senhas erradas em menos de 1 hora, de vários lugares: o login do painel ficou travado por 15 minutos. Ligue o login em duas etapas para isso não ser preciso.`);
  }
}
function avisarLoginNovo(req) {
  try {
    const geo = require('./geoip').localizar(req.ip);
    const lugar = geo?.texto || 'local desconhecido';
    const antes = db.all(`SELECT DISTINCT ip FROM registros_acesso WHERE dono = 'admin' AND created_at > datetime('now', '-60 days') LIMIT 500`)
      .map(r => require('./geoip').localizar(r.ip)?.texto || '');
    if (!antes.includes(lugar)) notificar(`login-novo-${req.ip}`, 'Login no painel de um lugar novo', `Alguém entrou no painel pelo IP ${req.ip} (${lugar}). Se não foi você, troque a senha agora e ligue o login em duas etapas.`);
  } catch { /* opcional */ }
}
const espera = () => new Promise(r => setTimeout(r, 400 + Math.floor(Math.random() * 400)));

// Responde { ok } ou { status, body }. Não cria a sessão: quem chama decide.
async function entrarAdmin(req, senha, codigo) {
  const ip = req.ip;
  const locked = checkRateLimit(ip);
  if (locked) return { status: 429, body: { error: `Muitas tentativas. Tente de novo em ${locked} min.` } };
  if (travadoAte > Date.now()) return { status: 429, body: { error: `O login do painel está travado por segurança. Tente de novo em ${Math.ceil((travadoAte - Date.now()) / 60000)} min.` } };
  const stored = settings.get('admin_password_hash');
  if (!stored) return { status: 400, body: { error: 'A senha do administrador ainda não foi criada. Abra /admin no computador do servidor para criá-la.' } };
  if (!verifyPassword(typeof senha === 'string' ? senha : '', stored)) {
    registerFailure(ip); falhaGeral(ip); await espera();
    return { status: 401, body: { error: 'Usuário ou senha incorretos.' } };
  }
  const dois = require('./admin2fa');
  if (dois.ativo()) {
    if (!codigo) return { status: 401, body: { error: 'Digite o código do app autenticador.', precisa_codigo: true } };
    if (!dois.conferir(String(codigo).slice(0, 20))) {
      registerFailure(ip); falhaGeral(ip); await espera();
      return { status: 401, body: { error: 'Código incorreto.', precisa_codigo: true } };
    }
  }
  clearFailures(ip);
  avisarLoginNovo(req);
  return { ok: true };
}
const _paraTestes = () => { falhasGerais = []; travadoAte = 0; attempts.clear(); };

function purgeExpiredSessions() {
  db.run(`DELETE FROM sessions WHERE expires_at <= datetime('now')`);
}

module.exports = {
  renovarSessao,
  hasPassword, setPassword, verifyPassword, initFromEnv, createSession, destroySession, isLoggedIn,
  requireAdmin, checkRateLimit, registerFailure, clearFailures, isLocalRequest, purgeExpiredSessions, MIN_PASSWORD,
  hashPassword, tokenHash, parseCookies, cookieFlags, entrarAdmin, SENHA_MAX, gastarTempo, NAO_EXISTE, _paraTestes,
};
