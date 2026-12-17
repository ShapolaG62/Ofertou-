// Acesso ao painel do administrador. O painel não fica mais em /admin nem na pasta pública do site:
//  1. ele mora num endereço secreto, sorteado no servidor (ex.: /k3Hq9…), que ninguém adivinha;
//  2. para abrir, além de entrar como admin (senha + código, se ligado), cada aparelho digita uma vez a
//     CHAVE DE ACESSO do painel. A chave fica guardada só como hash (scrypt) e o aparelho recebe um cookie
//     assinado (HMAC-SHA256) que vale 30 dias. Trocar a chave derruba todos os aparelhos;
//  3. as APIs do painel (/api/admin/...) também exigem esse cookie: sem ele nenhuma ação roda no servidor;
//  4. o HTML e o código do painel só saem do servidor para quem passou pelos dois passos.
// A primeira chave e o endereço ficam no arquivo data/CHAVE-DO-PAINEL.txt, no próprio servidor.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
// Rodando pela linha de comando (nova-chave-painel.bat): lê o mesmo .env do site (pasta de dados e chave do cofre)
if (require.main === module) { try { process.loadEnvFile(path.join(__dirname, '..', '.env')); } catch { /* sem .env */ } }
const db = require('./db');
const settings = require('./settings');
const auth = require('./auth');

const COOKIE = 'gp_pk';
const DIAS = 30;
const ARQUIVO = path.join(path.dirname(db.DB_PATH), 'CHAVE-DO-PAINEL.txt');
const LETRAS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sem 0/O e 1/I, para não confundir ao digitar
const LIVRES = new Set(['/api/admin/session', '/api/admin/login', '/api/admin/logout', '/api/admin/setup']);

const sortearCaminho = () => '/' + crypto.randomBytes(18).toString('base64url').replace(/^[-_]+/, 'p');
function sortearChave() {
  const b = crypto.randomBytes(20);
  const s = [...b].map(x => LETRAS[x % 32]).join(''); // 20 letras de 32 possíveis = 100 bits
  return s.match(/.{4}/g).join('-');
}
const normalizar = k => String(k || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 64);

function caminho() {
  let c = settings.get('painel_caminho');
  if (!c || !/^\/[A-Za-z0-9_-]{16,64}$/.test(c)) { c = sortearCaminho(); settings.set('painel_caminho', c); }
  return c;
}
const ativo = () => !!settings.get('painel_chave_hash');
const ehCaminho = p => { const c = caminho(); return p === c || p === c + '/'; };

function segredo() {
  let s = settings.get('painel_segredo');
  if (!s) { s = crypto.randomBytes(32).toString('hex'); settings.set('painel_segredo', s); }
  // Ligado ao hash da chave: trocar a chave invalida o cookie de todos os aparelhos
  return crypto.createHash('sha256').update(`${s}|${settings.get('painel_chave_hash') || ''}`).digest();
}
const assinar = exp => crypto.createHmac('sha256', segredo()).update(`v1.${exp}`).digest('hex');

function temChave(req) {
  if (!ativo()) return true;
  const token = auth.parseCookies(req.headers.cookie)[COOKIE];
  const [v, exp, sig] = String(token || '').split('.');
  if (v !== 'v1' || !/^\d{10,16}$/.test(exp || '') || !/^[a-f0-9]{64}$/.test(sig || '') || Number(exp) < Date.now()) return false;
  return crypto.timingSafeEqual(Buffer.from(sig, 'hex'), Buffer.from(assinar(exp), 'hex'));
}

function darCookie(req, res) {
  const exp = Date.now() + DIAS * 86400000;
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.append('Set-Cookie', `${COOKIE}=v1.${exp}.${assinar(exp)}; Max-Age=${DIAS * 86400}; Path=/; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`);
}
function tirarCookie(res) { res.append('Set-Cookie', `${COOKIE}=; Max-Age=0; Path=/; HttpOnly; SameSite=Lax`); }

function escreverArquivo(chave) {
  const texto = [
    'OFERTOU! — ACESSO AO PAINEL DO ADMINISTRADOR',
    '',
    `Endereço do painel: ${caminho()}`,
    '   (cole depois do domínio, ex.: https://tanoofertou.com.br' + caminho() + ')',
    `Chave de acesso:    ${chave}`,
    '',
    'Como entrar: faça login no site como "admin" e abra o endereço acima (ou "Painel admin" no menu).',
    'Na primeira vez em cada aparelho, o site pede esta chave. Depois ela vale 30 dias naquele aparelho.',
    '',
    'Guarde a chave num lugar seguro (gerenciador de senhas) e APAGUE ESTE ARQUIVO.',
    'Perdeu a chave? No servidor, rode nova-chave-painel.bat para gerar outra.',
    '',
  ].join('\r\n');
  try { fs.writeFileSync(ARQUIVO, texto, { mode: 0o600 }); } catch (e) { console.error('[PAINEL] não deu para gravar a chave:', e.message); }
}

// arquivo: false quando a chave é gerada dentro do painel (ela aparece na tela; o arquivo antigo é apagado)
function novaChave({ arquivo = true } = {}) {
  const chave = sortearChave();
  settings.set('painel_chave_hash', auth.hashPassword(normalizar(chave)));
  if (arquivo) escreverArquivo(chave);
  else { try { fs.unlinkSync(ARQUIVO); } catch { /* já não existia */ } }
  return chave;
}
function novoCaminho() {
  settings.set('painel_caminho', sortearCaminho());
  return caminho();
}

// Na primeira vez que o servidor liga com esta versão: sorteia o endereço e a chave
function garantir() {
  caminho();
  if (!ativo()) {
    novaChave();
    console.log(`[PAINEL] Endereço e chave de acesso do painel criados: veja ${ARQUIVO}`);
  }
}

// ── Tentativas erradas da chave ───────────────────────────────────────────────
const erros = new Map(); // ip → { n, desde }
function travado(ip) {
  const e = erros.get(ip);
  if (!e) return 0;
  if (Date.now() - e.desde > 15 * 60000) { erros.delete(ip); return 0; }
  return e.n >= 5 ? Math.ceil((e.desde + 15 * 60000 - Date.now()) / 60000) : 0;
}
function errou(req) {
  const e = erros.get(req.ip) || { n: 0, desde: Date.now() };
  e.n++;
  erros.set(req.ip, e);
  if (e.n === 5) {
    try {
      db.run(`INSERT OR IGNORE INTO admin_notificacoes (chave, tipo, titulo, texto, link) VALUES (?, 'seguranca', ?, ?, '/admin#account')`,
        `chave-painel-${req.ip}-${new Date().toISOString().slice(0, 13)}`, 'Chave do painel errada várias vezes',
        `Alguém logado como admin errou a chave de acesso do painel 5 vezes (IP ${req.ip}). Se não foi você, troque a senha e a chave.`);
    } catch { /* aviso opcional */ }
  }
  if (e.n >= 10) { try { require('./protecao').bloquear(req.ip, 'muitas chaves erradas do painel', req.path); } catch { /* opcional */ } }
}

// ── Middleware das APIs do painel ─────────────────────────────────────────────
function exigirChave(req, res, next) {
  const p = (req.baseUrl || '') + req.path;
  if (LIVRES.has(p) || !auth.hasPassword() || !auth.isLoggedIn(req) || temChave(req)) return next();
  res.setHeader('Cache-Control', 'no-store');
  res.status(403).json({ error: 'Abra o painel e digite a chave de acesso neste aparelho.', precisa_chave: true });
}

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function telaChave(erro) {
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow">
<title>Acesso — Ofertou!</title>
<style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;padding:20px;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#f3f6f4;color:#14231a}
.c{width:100%;max-width:400px;background:#fff;border-radius:16px;padding:26px 22px;box-shadow:0 8px 30px rgba(0,0,0,.08)}
h1{font-size:20px;margin:0 0 6px}p{margin:0 0 16px;color:#55645a;font-size:14px;line-height:1.45}
label{display:block;font-weight:600;font-size:14px;margin-bottom:6px}
input{width:100%;font-size:18px;letter-spacing:1px;padding:12px;border:1.5px solid #cfd8d2;border-radius:10px;text-transform:uppercase;font-family:ui-monospace,Consolas,monospace}
input:focus{outline:none;border-color:#0a9d58}
button{margin-top:14px;width:100%;padding:13px;font-size:16px;font-weight:700;color:#fff;background:#0a9d58;border:0;border-radius:10px;cursor:pointer}
.e{background:#fdecec;color:#a11d1d;padding:10px 12px;border-radius:8px;font-size:14px;margin-bottom:14px}
@media (prefers-color-scheme:dark){body{background:#0f1512;color:#e6efe9}.c{background:#18211c}p{color:#9fb0a5}input{background:#0f1512;color:#e6efe9;border-color:#2c3a31}}
</style></head><body><form class="c" method="post" action="${esc(caminho())}/chave" autocomplete="off">
<h1>🔐 Chave de acesso</h1>
<p>Para abrir o painel neste aparelho, digite a chave de acesso. Ela vale 30 dias aqui.</p>
${erro ? `<div class="e">${esc(erro)}</div>` : ''}
<label for="k">Chave</label>
<input id="k" name="chave" required maxlength="40" spellcheck="false" autocapitalize="characters" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX" autofocus>
<button type="submit">Entrar no painel</button>
</form></body></html>`;
}

// Comentários do HTML não saem do servidor (não ajudam ninguém a entender o painel)
let cacheHtml = { mtime: 0, caminho: '', html: '' };
function htmlDoPainel(arquivo) {
  const st = fs.statSync(arquivo);
  const c = caminho();
  if (cacheHtml.mtime !== st.mtimeMs || cacheHtml.caminho !== c) {
    const html = fs.readFileSync(arquivo, 'utf8')
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/\/js\/admin\.js\?v=/g, `${c}/painel.js?v=`)
      .replace(/\n\s*\n+/g, '\n');
    cacheHtml = { mtime: st.mtimeMs, caminho: c, html };
  }
  return cacheHtml.html;
}

function cabecalhos(res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  res.setHeader('Referrer-Policy', 'no-referrer'); // o endereço secreto não vai junto quando o painel abre fotos de outros sites
}

// Rotas: o endereço secreto, a tela da chave, o código do painel e o atalho /admin (só para o admin).
function rotas(app, { PAINEL_DIR, naoEncontrada }) {
  const html404 = res => { res.setHeader('Cache-Control', 'no-store'); return res.status(404).type('html').send(naoEncontrada()); };
  const form = require('express').urlencoded({ extended: false, limit: '2kb' });

  app.use((req, res, next) => {
    const p = req.path;
    // Atalho antigo: /admin só leva ao painel quem já entrou como admin. Para o resto do mundo, não existe.
    if (/^\/admin(\.html)?\/?$/i.test(p) || /^\/js\/admin\.js$/i.test(p)) {
      if (req.method !== 'GET' || p.endsWith('.js')) return html404(res);
      const podeVer = auth.hasPassword() ? auth.isLoggedIn(req) : auth.isLocalRequest(req);
      if (!podeVer) {
        // Vindo de outro site (a extensão volta do Mercado Livre para /admin): o navegador não manda o cookie da
        // sessão (SameSite=Strict) nessa ida. Responde "não encontrada" com um recarregar: a segunda ida já é do
        // próprio site, com o cookie. O ?volta= muda o endereço de propósito: com # no fim (#mining), abrir o mesmo
        // endereço só rolaria a página, sem pedir nada ao servidor, e a tela ficaria branca para sempre. Robôs e quem não é admin continuam vendo só a página inexistente.
        if (req.headers['sec-fetch-site'] === 'cross-site' && req.headers['sec-fetch-dest'] === 'document') {
          res.setHeader('Cache-Control', 'no-store');
          return res.status(404).type('html').send('<!DOCTYPE html><meta charset="utf-8"><meta name="robots" content="noindex"><title>Ofertou!</title><script>var u=new URL(location.href);u.searchParams.set("volta",Date.now());location.replace(u.href)</script>');
        }
        return html404(res);
      }
      const q = req.originalUrl.includes('?') ? req.originalUrl.slice(req.originalUrl.indexOf('?')) : '';
      res.setHeader('Cache-Control', 'no-store');
      return res.redirect(302, caminho() + q);
    }
    const c = caminho();
    if (p !== c && p !== c + '/' && !p.startsWith(c + '/')) return next();
    cabecalhos(res);
    const resto = p.slice(c.length);
    // Antes de existir a senha, só o próprio computador do servidor abre (tela de criar a senha)
    if (!auth.hasPassword()) {
      if (!auth.isLocalRequest(req)) return html404(res);
    } else if (!auth.isLoggedIn(req)) return html404(res);

    if (resto === '/chave' && req.method === 'POST') {
      return form(req, res, () => {
        const min = travado(req.ip);
        if (min) return res.status(429).type('html').send(telaChave(`Muitas tentativas. Tente de novo em ${min} min.`));
        const hash = settings.get('painel_chave_hash');
        const digitada = normalizar(req.body?.chave);
        if (!hash || !digitada || !auth.verifyPassword(digitada, hash)) {
          errou(req);
          try { require('./registro-acesso').gravar(req, 'admin', 'chave-painel-errada'); } catch { /* opcional */ }
          return res.status(401).type('html').send(telaChave('Chave incorreta.'));
        }
        erros.delete(req.ip);
        try { require('./registro-acesso').gravar(req, 'admin', 'chave-painel'); } catch { /* opcional */ }
        darCookie(req, res);
        res.redirect(303, c);
      });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return html404(res);
    // Aberto direto na barra de endereço: o painel abre dentro da central, como as outras áreas
    if ((resto === '' || resto === '/') && auth.hasPassword() && req.headers['sec-fetch-dest'] === 'document'
      && !req.query.embed && !/OfertouApp/.test(req.headers['user-agent'] || '')) {
      return res.redirect(302, '/central?p=' + encodeURIComponent(req.originalUrl));
    }
    if (auth.hasPassword() && !temChave(req)) return res.status(200).type('html').send(telaChave());
    if (resto === '' || resto === '/') return res.type('html').send(htmlDoPainel(path.join(PAINEL_DIR, 'painel.html')));
    if (resto === '/painel.js') return res.type('application/javascript').sendFile(path.join(PAINEL_DIR, 'painel.js'));
    return html404(res);
  });
}

module.exports = {
  COOKIE, caminho, ehCaminho, ativo, temChave, darCookie, tirarCookie, novaChave, novoCaminho, garantir,
  exigirChave, rotas, normalizar, _telaChave: telaChave, ARQUIVO,
};

// Linha de comando (no servidor): node src/painel-acesso.js nova-chave | novo-endereco
if (require.main === module) {
  const cmd = process.argv[2];
  if (cmd === 'nova-chave') {
    const k = novaChave();
    console.log(`\nNova chave de acesso do painel: ${k}\nEndereço do painel: ${caminho()}\nTambém gravado em ${ARQUIVO}\n`);
  } else if (cmd === 'novo-endereco') {
    novoCaminho();
    const k = novaChave();
    console.log(`\nNovo endereço do painel: ${caminho()}\nNova chave: ${k}\nTambém gravado em ${ARQUIVO}\n`);
  } else {
    console.log('Uso: node src/painel-acesso.js nova-chave | novo-endereco');
  }
  process.exit(0);
}
