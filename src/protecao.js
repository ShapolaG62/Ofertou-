// Proteção contra invasores, antes de qualquer rota do site:
//  • cabeçalhos de segurança em todas as respostas;
//  • áreas privadas (painel, APIs, contas) com "noindex" no cabeçalho, em vez de listadas no robots.txt;
//  • armadilha de robôs: quem procura arquivos de invasão (.env, .git, wp-admin, phpmyadmin, .php...) ou manda
//    ataques no endereço (../, union select, <script>) é bloqueado por 24 h e o admin é avisado;
//  • limite de pedidos às APIs por IP (robô que tenta milhares de combinações é freado).
// O administrador logado nunca é bloqueado. Os bloqueios ficam na memória e somem quando o site reinicia.
const db = require('./db');

const BLOQUEIO_MS = 24 * 3600000;
const JANELA_ARMADILHA_MS = 10 * 60000;
const TOQUES_PARA_BLOQUEAR = 3;     // 3 endereços de invasão em 10 min = robô
const API_MAX_POR_MIN = 600;
const GRUPO_MAX_POR_MIN = 60;         // entradas e fotos dos grupos do WhatsApp por IP por minuto (uma pessoa abre poucas)
const ROTAS_GRUPO = /^\/(grupo\/(entrar|foto\/)|g\/[^/]+\/entrar)/i;
const grupoHits = new Map();        // pedidos às APIs por IP por minuto (o site usa bem menos)

// Endereços que só um robô de invasão procura (o Ofertou! não tem nenhum deles)
const ARMADILHA = [
  /(^|\/)\.(env|git|svn|hg|htaccess|htpasswd|ds_store|aws|ssh|npmrc|docker|vscode|idea)(\/|$|\.|~)/i,
  /\/wp-(admin|login|content|includes|json|config)/i, /\/xmlrpc\.php/i, /phpmyadmin|\/pma\/|\/myadmin/i, /\.(php\d?|asp|aspx|jsp|cgi|pl)(\/|$)/i,
  /\/cgi-bin\//i, /\/(actuator|server-status|server-info|solr|jenkins|manager\/html|boaform|hnap1|owa\/|autodiscover)/i,
  /\/(backup|dump|database|db|site|www)\.(zip|tar|gz|sql|rar|7z|bak)$/i, /\.(sql|bak|old|swp)$/i,
  /\/(config|secrets?|credentials?)\.(json|ya?ml|xml|ini|env)$/i, /\/(package-lock|composer)\.json$/i, /\/data\/ofertas\.db/i,
  /\/etc\/(passwd|shadow)/i, /\/proc\/self/i,
];
// Ataques escritos no endereço: subir pastas, injeção de SQL, script, comandos
const ATAQUE_NA_URL = /(\.\.[/\\])|(%2e%2e[%2f%5c/\\])|(\bunion\s+(all\s+)?select\b)|(<\s*script)|(%3cscript)|(\bsleep\s*\(\s*\d)|(benchmark\s*\()|(\$\{jndi:)|(;\s*(cat|wget|curl)\s)/i;

// Áreas que não devem aparecer no Google (antes ficavam listadas no robots.txt, que qualquer um lê)
const PRIVADO = /^\/(admin|central|api|conta|cliente|postagens|trabalho|moderacao|equipe|sac|mensagens|o|p|ir|oferta|grupo|g|assinar|perfil)(\/|\.html|$)/i;

const armadilha = new Map(); // ip → [tempos]
const bloqueados = new Map(); // ip → { ate, motivo }
const apiHits = new Map();    // ip → { inicio, n }

function avisarAdmin(ip, motivo, caminho) {
  try {
    const dia = new Date().toISOString().slice(0, 10);
    db.run(`INSERT OR IGNORE INTO admin_notificacoes (chave, tipo, titulo, texto, link) VALUES (?, 'seguranca', ?, ?, '/admin')`,
      `bloqueio-${ip}-${dia}`, 'Tentativa de invasão bloqueada',
      `O IP ${ip} foi bloqueado por 24 h: ${motivo} (último endereço tentado: ${String(caminho).slice(0, 120)}).`);
  } catch { /* o aviso é opcional */ }
}

function bloquear(ip, motivo, caminho) {
  if (bloqueados.has(ip)) return;
  bloqueados.set(ip, { ate: Date.now() + BLOQUEIO_MS, motivo });
  console.log(`[PROTEÇÃO] IP ${ip} bloqueado por 24 h: ${motivo} (${String(caminho).slice(0, 120)})`);
  avisarAdmin(ip, motivo, caminho);
}

function estaBloqueado(ip) {
  const b = bloqueados.get(ip);
  if (!b) return false;
  if (b.ate <= Date.now()) { bloqueados.delete(ip); return false; }
  return true;
}

function tocouArmadilha(ip, caminho, motivo) {
  const agora = Date.now();
  const lista = (armadilha.get(ip) || []).filter(t => agora - t < JANELA_ARMADILHA_MS);
  lista.push(agora);
  armadilha.set(ip, lista);
  if (lista.length >= TOQUES_PARA_BLOQUEAR) bloquear(ip, motivo, caminho);
}

function cabecalhos(req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN'); // só o próprio site pode exibir as páginas num quadro (o SAC dentro do painel)
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups'); // o login do Google abre numa janela
  // Só regras que não dependem da lista de scripts do site (anúncios do Google e Analytics continuam funcionando)
  res.setHeader('Content-Security-Policy', `frame-ancestors 'self'; base-uri 'self'; object-src 'none'${req.secure ? '; upgrade-insecure-requests' : ''}`);
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), usb=(), payment=(self)');
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  if (PRIVADO.test(req.path)) res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  // Painel e contas: nada guardado em cache (nem no navegador, nem na Cloudflare)
  if (/^\/(api\/admin|admin|central|api\/conta|api\/cliente)(\/|\.html|$)/i.test(req.path)) res.setHeader('Cache-Control', 'no-store');
}

function middleware(req, res, next) {
  const ip = req.ip || '';
  cabecalhos(req, res);
  const adminLogado = () => { try { return require('./auth').isLoggedIn(req); } catch { return false; } };
  if (estaBloqueado(ip) && !adminLogado()) {
    res.setHeader('Connection', 'close');
    return res.status(403).type('text/plain').send('Acesso bloqueado.');
  }
  const abre = v => { try { return decodeURIComponent(String(v).replace(/\+/g, ' ')); } catch { return String(v); } };
  const caminho = abre(req.path);
  const url = req.originalUrl || '';
  const ataque = ATAQUE_NA_URL.test(url) || ATAQUE_NA_URL.test(abre(url)) || ATAQUE_NA_URL.test(abre(abre(url)));
  if (ataque || ARMADILHA.some(r => r.test(caminho))) {
    if (!adminLogado()) tocouArmadilha(ip, url, ataque ? 'ataque escrito no endereço' : 'procurou arquivos de invasão');
    return res.status(404).type('text/plain').send('Não encontrado');
  }
  // Grupos: robô que abre o link de entrar sem parar é freado (cada entrada grava a contagem e pode buscar a foto no WhatsApp)
  if (ROTAS_GRUPO.test(req.path)) {
    const agora = Date.now();
    let g = grupoHits.get(ip);
    if (!g || agora - g.inicio >= 60000) { g = { inicio: agora, n: 0 }; grupoHits.set(ip, g); }
    g.n++;
    if (g.n > GRUPO_MAX_POR_MIN && !adminLogado()) {
      if (g.n > GRUPO_MAX_POR_MIN * 5) bloquear(ip, `mais de ${GRUPO_MAX_POR_MIN * 5} entradas nos grupos em 1 minuto`, url);
      res.setHeader('Retry-After', '60');
      return res.status(429).type('text/plain').send('Muitos pedidos seguidos. Espere um minuto e tente de novo.');
    }
  }
  if (req.path.startsWith('/api/') && !/^\/api\/img\//.test(req.path)) {
    const agora = Date.now();
    let h = apiHits.get(ip);
    if (!h || agora - h.inicio >= 60000) { h = { inicio: agora, n: 0 }; apiHits.set(ip, h); }
    h.n++;
    if (h.n > API_MAX_POR_MIN && !adminLogado()) {
      if (h.n > API_MAX_POR_MIN * 5) bloquear(ip, `mais de ${API_MAX_POR_MIN * 5} pedidos às APIs em 1 minuto`, url);
      res.setHeader('Retry-After', '60');
      return res.status(429).json({ error: 'Muitos pedidos seguidos. Espere um minuto e tente de novo.' });
    }
  }
  next();
}

// Limpeza das listas (para a memória não crescer)
setInterval(() => {
  const agora = Date.now();
  for (const [ip, b] of bloqueados) if (b.ate <= agora) bloqueados.delete(ip);
  for (const [ip, l] of armadilha) if (!l.some(t => agora - t < JANELA_ARMADILHA_MS)) armadilha.delete(ip);
  for (const [ip, h] of apiHits) if (agora - h.inicio >= 60000) apiHits.delete(ip);
  for (const [ip, h] of grupoHits) if (agora - h.inicio >= 60000) grupoHits.delete(ip);
}, 10 * 60000).unref();

const listaBloqueados = () => [...bloqueados].filter(([, b]) => b.ate > Date.now()).map(([ip, b]) => ({ ip, motivo: b.motivo, ate: new Date(b.ate).toISOString() }));
const desbloquear = ip => bloqueados.delete(String(ip));
const _paraTestes = () => { armadilha.clear(); bloqueados.clear(); apiHits.clear(); grupoHits.clear(); };

module.exports = { middleware, bloquear, estaBloqueado, listaBloqueados, desbloquear, ARMADILHA, ATAQUE_NA_URL, _paraTestes };
