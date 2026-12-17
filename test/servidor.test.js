// Liga o servidor de verdade num banco temporário e testa pelos endereços: cabeçalhos, login em duas etapas nas duas portas
// de entrada, cliques e páginas públicas. Rode com: npm test
const os = require('os');
const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('child_process');

const PASTA = fs.mkdtempSync(path.join(os.tmpdir(), 'ofertou-servidor-'));
const PORTA = 39000 + Math.floor(Math.random() * 500);
const BASE = `http://127.0.0.1:${PORTA}`;
const SENHA = 'Kw9#vTz4!qLm2x';
let proc;

const pede = (p, opts = {}) => fetch(BASE + p, { redirect: 'manual', ...opts });
const json = (p, body, cookie) => pede(p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) }, body: JSON.stringify(body) });
const cookieDe = r => (r.headers.get('set-cookie') || '').split(';')[0];
// Painel: endereço secreto e chave de acesso que o servidor gravou no arquivo da pasta de dados
let ACESSO = null;
function acessoPainel() {
  if (!ACESSO) {
    const t = fs.readFileSync(path.join(PASTA, 'CHAVE-DO-PAINEL.txt'), 'utf8');
    ACESSO = { caminho: t.match(/Endereço do painel: (\S+)/)[1], chave: t.match(/Chave de acesso:\s+(\S+)/)[1] };
  }
  return ACESSO;
}
const digitarChave = (cookie, chave) => pede(acessoPainel().caminho + '/chave', {
  method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Cookie: cookie }, body: 'chave=' + encodeURIComponent(chave),
});
// Sessão de admin + chave do painel digitada neste "aparelho"
const comChave = async admin => `${admin}; ${cookieDe(await digitarChave(admin, acessoPainel().chave))}`;

test.before(async () => {
  proc = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DATA_DIR: PASTA, PORT: String(PORTA), DISABLE_MINER: '1', DISABLE_AGENDA: '1', ADMIN_PASSWORD: SENHA, NODE_ENV: 'test' },
    stdio: ["ignore", "ignore", process.env.TESTE_VERBOSO ? "inherit" : "ignore"],
  });
  for (let i = 0; i < 60; i++) {
    try {
      if ((await pede('/healthz')).ok) {
        // O banco novo vem com o site fechado para quem não tem login: abre, como está no ar
        const c = await comChave(cookieDe(await json('/api/admin/login', { password: SENHA })));
        await pede('/api/admin/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: c }, body: JSON.stringify({ exigir_login: '0' }) });
        return;
      }
    } catch { /* ainda ligando */ }
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error('o servidor não ligou');
});
test.after(async () => {
  proc?.kill();
  await new Promise(r => setTimeout(r, 500));
  try { fs.rmSync(PASTA, { recursive: true, force: true }); } catch { /* o Windows pode segurar o arquivo por um instante */ }
});

test('páginas públicas, 404 e cabeçalhos de segurança', async () => {
  const home = await pede('/');
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-security-policy'), /frame-ancestors/);
  assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
  assert.match(await home.text(), /rel="canonical"/);
  assert.equal((await pede('/nao-existe')).status, 404);
  assert.equal((await pede('/ofertas/nao-existe')).status, 404);
  assert.equal((await pede('/ofertas/celulares')).status, 200);
  assert.equal((await pede('/favicon.ico')).status, 301);
  assert.match(await (await pede('/robots.txt')).text(), /Disallow: \/oferta\//);
  assert.match(await (await pede('/sitemap.xml')).text(), /\/ofertas\/celulares/);
  assert.equal((await pede('/data/ofertas.db')).status, 404, 'o banco não é servido');
  // Arquivo estranho que apareça na pasta de fotos nunca é entregue (webshell)
  fs.mkdirSync(path.join(PASTA, 'uploads'), { recursive: true });
  // (.php não entra aqui: só de pedir, a proteção contra robôs já bloqueia o IP, e os outros testes usam o mesmo IP)
  fs.writeFileSync(path.join(PASTA, 'uploads', 'x.html'), '<script>alert(1)</script>');
  fs.writeFileSync(path.join(PASTA, 'uploads', 'x.svg'), '<svg onload="alert(1)"/>');
  fs.writeFileSync(path.join(PASTA, 'uploads', 'nota.txt'), '<?php system($_GET["c"]); ?>');
  for (const p of ['/uploads/x.html', '/uploads/x.svg', '/uploads/nota.txt']) assert.equal((await pede(p)).status, 404, p);
});

test('busca confirmada e listas de mais pesquisados', async () => {
  const r = await json('/api/offers/termo', { q: '#perfil' });
  assert.deepEqual(await r.json(), { status: 'ignorado' });
  assert.deepEqual(await (await pede('/api/offers/termo?q=nada')).json(), { status: 'cadastrado' });
  assert.notEqual((await pede('/api/offers/populares')).status, 200, 'as listas não são públicas');
  assert.equal((await pede('/api/cliente/populares')).status, 401);
});

test('visitante: sessão sem erro e áreas fechadas', async () => {
  assert.deepEqual(await (await pede('/api/sessao')).json(), { logado: false });
  for (const p of ['/api/admin/backups', '/api/admin/2fa', '/api/admin/offers/suspeitas', '/api/admin/dashboard']) {
    const r = await pede(p);
    assert.equal(r.status, 404, `${p}: painel escondido, responde como endereço inexistente`);
    assert.deepEqual(await r.json(), { error: 'Rota não encontrada.' });
  }
  // O painel não aparece para quem não entrou como administrador
  const painel = await pede('/admin');
  assert.equal(painel.status, 404);
  assert.match(await painel.text(), /Página não encontrada/);
  assert.equal((await pede('/admin.html')).status, 404);
  assert.equal((await pede('/js/admin.js?v=1')).status, 404, 'nem o código do painel');
  assert.equal((await pede('/api/admin/session')).status, 404);
  assert.equal((await json('/api/admin/login', { password: 'Errada#123' })).status, 404, 'senha errada não revela o painel');
  const robots = await (await pede('/robots.txt')).text();
  assert.ok(!/admin|\/api\//.test(robots), 'o robots.txt não aponta o painel');
});

test('painel: endereço secreto, chave de acesso por aparelho e /admin inexistente', async () => {
  const { caminho, chave } = acessoPainel();
  assert.match(caminho, /^\/[A-Za-z0-9_-]{16,}$/);
  assert.ok(!/admin/i.test(caminho));
  // Visitante: nada no endereço secreto
  for (const p of [caminho, caminho + '/painel.js', '/admin', '/admin.html', '/js/admin.js']) assert.equal((await pede(p)).status, 404, p);
  assert.equal((await digitarChave('', chave)).status, 404, 'sem login a tela da chave nem existe');
  // Volta da extensão (vinda do Mercado Livre): o navegador não manda o cookie Strict; a página recarrega uma vez
  const deFora = await pede('/admin?ml-importar=1', { headers: { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Dest': 'document' } });
  assert.equal(deFora.status, 404);
  const ponte = await deFora.text();
  assert.match(ponte, /location\.replace/);
  assert.match(ponte, /searchParams\.set\("volta"/, 'o endereço precisa mudar: com #mining, repetir o mesmo não recarrega (tela branca)');
  assert.doesNotMatch(await (await pede('/admin', { headers: { 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Dest': 'document' } })).text(), /location\.replace/, 'do próprio site: só a página inexistente');

  const admin = cookieDe(await json('/api/admin/login', { password: SENHA }));
  const com = h => ({ headers: { Cookie: admin, ...h } });
  // /admin só leva o admin logado ao endereço secreto
  const atalho = await pede('/admin?x=1', com());
  assert.equal(atalho.status, 302);
  assert.equal(atalho.headers.get('location'), caminho + '?x=1');
  // Logado, mas sem a chave neste aparelho: só a tela da chave, nada do painel
  const tela = await pede(caminho, com());
  assert.equal(tela.status, 200);
  const html = await tela.text();
  assert.match(html, /Chave de acesso/);
  assert.ok(!html.includes('ofertou-painel'), 'a extensão não roda na tela da chave');
  assert.ok(!/data-tab=|\/api\/admin/.test(html), 'a tela da chave não mostra nada do painel');
  assert.equal(tela.headers.get('referrer-policy'), 'no-referrer');
  assert.match(tela.headers.get('x-robots-tag'), /noindex/);
  assert.ok(!/api\(/.test(await (await pede(caminho + '/painel.js', com())).text()), 'sem a chave, nem o código do painel');
  const semChave = await pede('/api/admin/dashboard', com());
  assert.equal(semChave.status, 403);
  assert.equal((await semChave.json()).precisa_chave, true);
  assert.equal((await (await pede('/api/admin/session', com())).json()).chave, false);
  // Chave errada e cookie falsificado não entram
  assert.equal((await digitarChave(admin, 'AAAA-BBBB-CCCC-DDDD-EEEE')).status, 401);
  const falso = `${admin}; gp_pk=v1.${Date.now() + 9e8}.${'a'.repeat(64)}`;
  assert.equal((await pede('/api/admin/dashboard', { headers: { Cookie: falso } })).status, 403);
  // Chave certa (com espaço e minúsculas, como alguém digitaria): o painel abre
  const ok = await digitarChave(admin, ' ' + chave.toLowerCase().replace(/-/g, ' ') + ' ');
  assert.equal(ok.status, 303);
  assert.match(ok.headers.get('set-cookie'), /^gp_pk=v1\.\d+\.[a-f0-9]{64};.*HttpOnly/);
  const liberado = `${admin}; ${cookieDe(ok)}`;
  const painel = await pede(caminho, { headers: { Cookie: liberado } });
  const ph = await painel.text();
  assert.match(ph, /data-tab="account"/);
  assert.match(ph, /<meta name="ofertou-painel"/, 'a marca que a extensão usa para achar o painel');
  assert.ok(ph.includes(caminho + '/painel.js?v='), 'o código do painel vem do endereço secreto');
  assert.ok(!ph.includes('<!--'), 'sem comentários no HTML');
  assert.equal(painel.headers.get('cache-control'), 'no-store');
  const js = await pede(caminho + '/painel.js', { headers: { Cookie: liberado } });
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type'), /javascript/);
  assert.equal((await pede('/api/admin/dashboard', { headers: { Cookie: liberado } })).status, 200);
  // Aberto direto na barra de endereço: vai para a central
  const doc = await pede(caminho, { headers: { Cookie: liberado, 'Sec-Fetch-Dest': 'document' } });
  assert.equal(doc.status, 302);
  assert.equal(doc.headers.get('location'), '/central?p=' + encodeURIComponent(caminho));
  // A central aponta para o endereço secreto
  const areas = (await (await pede('/api/central', { headers: { Cookie: liberado } })).json()).areas;
  assert.equal(areas.find(a => a.id === 'admin').inicio, caminho);
  // Chave nova pelo painel: este aparelho continua; o cookie antigo (outros aparelhos) deixa de valer
  assert.equal((await json('/api/admin/painel-acesso/nova-chave', { senha: 'errada' }, liberado)).status, 400);
  const nova = await json('/api/admin/painel-acesso/nova-chave', { senha: SENHA }, liberado);
  assert.equal(nova.status, 200);
  const dn = await nova.json();
  assert.match(dn.chave, /^([A-Z2-9]{4}-){4}[A-Z2-9]{4}$/);
  assert.notEqual(dn.chave, chave);
  assert.equal((await pede('/api/admin/dashboard', { headers: { Cookie: liberado } })).status, 403, 'o cookie antigo caiu');
  assert.equal((await pede('/api/admin/dashboard', { headers: { Cookie: `${admin}; ${cookieDe(nova)}` } })).status, 200);
  assert.ok(!fs.existsSync(path.join(PASTA, 'CHAVE-DO-PAINEL.txt')), 'a chave gerada na tela não fica gravada em arquivo');
  ACESSO.chave = dn.chave;
});

test('login em duas etapas nas duas portas de entrada', async () => {
  // Gera o código como o app do celular faria (sem abrir o banco temporário do servidor neste processo)
  const crypto = require('crypto');
  const dois = {
    contador: () => Math.floor(Date.now() / 30000),
    codigo(segredo, n) {
      const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
      let bits = '';
      for (const c of segredo.replace(/ /g, '')) bits += A.indexOf(c).toString(2).padStart(5, '0');
      const chave = Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2)));
      const m = Buffer.alloc(8); m.writeBigUInt64BE(BigInt(n));
      const h = crypto.createHmac('sha1', chave).update(m).digest();
      return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1000000).padStart(6, '0');
    },
  };
  const r0 = await json('/api/admin/login', { password: SENHA });
  assert.equal(r0.status, 200);
  const admin = await comChave(cookieDe(r0));
  assert.deepEqual(await (await pede('/api/sessao', { headers: { Cookie: admin } })).json(), { logado: true });

  assert.equal((await json('/api/admin/2fa/iniciar', { senha: 'errada' }, admin)).status, 400);
  const ini = await (await json('/api/admin/2fa/iniciar', { senha: SENHA }, admin)).json();
  assert.match(ini.qr, /<svg/);
  const agora = dois.contador();
  const conf = await (await json('/api/admin/2fa/confirmar', { codigo: dois.codigo(ini.segredo, agora) }, admin)).json();
  assert.equal(conf.codigos.length, 8);
  assert.equal((await pede('/api/admin/2fa', { headers: { Cookie: admin } })).status, 200, 'a sessão atual continua');

  // Painel: senha certa não entra sem o código
  const s1 = await json('/api/admin/login', { password: SENHA });
  assert.equal(s1.status, 401);
  assert.equal((await s1.json()).precisa_codigo, true);
  assert.equal(cookieDe(s1), '', 'nenhuma sessão antes do código');
  assert.equal((await json('/api/admin/login', { password: SENHA, codigo: '000000' })).status, 401);

  // /conta (usuário "admin"): mesma regra
  const s2 = await json('/api/conta/entrar', { email: 'admin', senha: SENHA });
  assert.equal(s2.status, 401);
  assert.equal((await s2.json()).precisa_codigo, true);
  const s3 = await json('/api/conta/entrar', { email: 'admin', senha: SENHA, codigo: conf.codigos[0] });
  assert.equal(s3.status, 200, 'código de recuperação entra');
  assert.equal((await s3.json()).admin, true);

  // Código do app, uma vez só
  const novo = dois.codigo(ini.segredo, agora + 1);
  const s4 = await json('/api/admin/login', { password: SENHA, codigo: novo });
  assert.equal(s4.status, 200);
  assert.ok(cookieDe(s4).startsWith('gp_admin='));
  assert.equal((await json('/api/admin/login', { password: SENHA, codigo: novo })).status, 401, 'o mesmo código não entra de novo');

  // Desligar pede senha e código
  assert.equal((await json('/api/admin/2fa/desligar', { senha: SENHA, codigo: '000000' }, admin)).status, 400);
  assert.equal((await json('/api/admin/2fa/desligar', { senha: SENHA, codigo: conf.codigos[1] }, admin)).status, 200);
  assert.equal((await json('/api/admin/login', { password: SENHA })).status, 200);
});

test('API própria de WhatsApp: sem login ou sem a chave, nada abre', async () => {
  for (const p of ['/api/admin/wa/status', '/api/admin/wa/conversas', '/api/admin/wa/chave', '/api/admin/wa/grupos', '/api/admin/wa/foto/1@g.us']) {
    assert.equal((await pede(p)).status, 404, p); // painel escondido
  }
  for (const p of ['/api/cliente/wa/status', '/api/cliente/wa/conversas', '/api/wa/status', '/api/wa/mensagens', '/api/wa/grupos', '/api/wa/ofertas', '/api/wa/fila', '/api/wa/resultados']) {
    assert.equal((await pede(p)).status, 401, p);
  }
  for (const p of ['/api/admin/wa/conectar', '/api/admin/wa/desconectar', '/api/admin/wa/enviar', '/api/admin/wa/chave']) {
    assert.equal((await json(p, { para: '120363000000000001@g.us', texto: 'x' })).status, 404, p);
  }
  for (const p of ['/api/cliente/wa/conectar', '/api/wa/enviar', '/api/wa/postar', '/api/wa/fila']) {
    assert.equal((await json(p, { para: '120363000000000001@g.us', texto: 'x' })).status, 401, p);
  }
  assert.equal((await pede('/api/wa/status', { headers: { Authorization: 'Bearer chave-errada' } })).status, 401);
  assert.equal((await json('/api/wa/conectar', {})).status, 401, 'a chave não conecta o número');
  assert.equal((await json('/api/whatsapp/webhook/qualquer', {})).status, 404, 'o endereço de aviso da Z-API e da Evolution saiu');
});

test('extensão do Chrome: busca do Mercado Livre pela chave, com página grande', async () => {
  const c = await comChave(cookieDe(await json('/api/admin/login', { password: SENHA })));
  const { chave } = await (await pede('/api/admin/extensao/leitor', { headers: { Cookie: c } })).json();
  assert.ok(chave);
  assert.equal((await pede('/api/extensao/ml-buscas', { headers: { 'X-Ofertou-Chave': 'errada' } })).status, 401);
  const r = await pede('/api/extensao/ml-buscas', { headers: { 'X-Ofertou-Chave': chave } });
  assert.equal(r.status, 200);
  assert.ok(Array.isArray((await r.json()).buscas));
  // Página no formato do Mercado Livre, com ~1 MB de enchimento (a página real tem perto disso)
  const texto = '0:{"optimizedResponse":{"results":[{"id":"POLYCARD","polycard":{"metadata":{"id":"MLB3505290114"},'
    + '"pictures":{"pictures":[{"id":"624087-MLB69000247214_042023"}]},"components":[{"type":"title","title":{"text":"Chinelo Babuche Nellie Boaonda"}},'
    + '{"type":"price","price":{"price_labels":[{"values":[{"key":"previous_price","price":{"value":99.99,"previous":true}}]}],"current_price":{"value":68.99}}}]}}],'
    + `"enchimento":"${'x'.repeat(1024 * 1024)}"}}\n`;
  const html = `_n.ctx.s["nr"].q(${JSON.stringify(texto)})`;
  const sem = await pede('/api/extensao/ml-busca', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ query: 'chinelo', html }) });
  assert.equal(sem.status, 401, 'sem chave não grava');
  const ok = await pede('/api/extensao/ml-busca', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Ofertou-Chave': chave }, body: JSON.stringify({ query: 'chinelo', html }) });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { encontradas: 1, gravadas: 1 });
  const lojas = await (await pede('/api/admin/stores', { headers: { Cookie: c } })).json();
  assert.equal(lojas.ml_chrome.gravadas, 1);
});

test('página do grupo: sem lista de grupos, leva ao grupo principal (não volta para o início)', async () => {
  const pagina = await pede('/grupo');
  assert.equal(pagina.status, 200, 'antes, /grupo voltava para a página inicial');
  assert.match(await pagina.text(), /href="\/grupo\/entrar"/);
  const entrar = await pede('/grupo/entrar');
  assert.equal(entrar.status, 302);
  assert.match(entrar.headers.get('location'), /^https:\/\/chat\.whatsapp\.com\//);
});
