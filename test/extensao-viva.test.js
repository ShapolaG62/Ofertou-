// O Chrome desliga o fundo da extensão ~30 s depois da última chamada a chrome.*. A leitura dos anúncios (conferência de
// preços) não pode gastar esse tempo e deixar a mineração do Mercado Livre sem rodar. Aqui o tempo corre 20x mais rápido.
const fs = require('fs'), path = require('path'), vm = require('vm');
const test = require('node:test');
const assert = require('node:assert/strict');
const CODIGO = fs.readFileSync(process.env.FUNDO_JS || path.join(__dirname, '../extensao-comissao/fundo.js'), 'utf8');
const RAPIDO = 20, VIDA_MS = 30000 / RAPIDO;

async function umMinuto({ anuncios, falhaAnuncio = false, siteMudo = false }) {
  const feito = { lidos: 0, buscas: 0, pedidos: [] };
  let ultima = Date.now();
  const vivo = () => Date.now() - ultima < VIDA_MS;
  const toque = v => { if (vivo()) ultima = Date.now(); return Promise.resolve(v); };
  const ouvinte = { addListener() {} };
  const relogios = new Set();
  const ctx = {
    console, URL, AbortController, JSON, Promise,
    setTimeout: (f, ms) => { const t = setTimeout(() => { if (vivo()) f(); }, ms / RAPIDO); relogios.add(t); return t; }, clearTimeout,
    setInterval: (f, ms) => { const t = setInterval(() => { if (vivo()) f(); }, ms / RAPIDO); relogios.add(t); return t; }, clearInterval,
    fetch: (url, op = {}) => new Promise((ok, erro) => setTimeout(() => {
      if (!vivo()) return; // extensão desligada: nada volta
      feito.pedidos.push(String(url));
      const json = v => ok({ ok: true, status: 200, url: String(url), json: async () => v, text: async () => JSON.stringify(v) });
      // Site no meio de uma atualização: aceita o pedido e não responde; só o limite de tempo da extensão a solta
      if (siteMudo && feito.pedidos.length <= 6 && url.includes('site.test')) { op.signal?.addEventListener('abort', () => erro(new Error('tempo esgotado'))); return; }
      if (url.includes('/ml-pendentes')) return json({ itens: Array.from({ length: anuncios }, (_, i) => ({ item: `MLB400000000${i}`, url: `https://produto.mercadolivre.com.br/MLB-400000000${i}` })) });
      if (url.includes('/ml-buscas')) return json({ buscas: ['a', 'b', 'c', 'd'].map(q => ({ query: q, url: `https://lista.mercadolivre.com.br/${q}` })) });
      if (url.includes('/ml-lidos')) { feito.lidos += JSON.parse(op.body).itens.filter(i => !i.erro).length; return json({}); }
      if (url.includes('/ml-busca')) { feito.buscas++; return json({}); }
      if (falhaAnuncio && url.includes('produto.')) return erro(new Error('falhou'));
      ok({ ok: true, status: 200, url: String(url), text: async () => '<meta property="og:title" content="Panela - R$ 100,00">' });
    }, (url.includes('mercadolivre') ? 3500 : 300) / RAPIDO)),
    chrome: {
      storage: { local: { get: () => toque({ leitorChave: 'k', leitorSite: 'https://site.test' }) }, onChanged: ouvinte },
      runtime: { id: 'x', getPlatformInfo: () => toque({}), getManifest: () => ({ version: '9.9.9' }), getURL: p => `chrome-extension://x/${p}`, reload() {}, onInstalled: ouvinte, onStartup: ouvinte, onMessage: ouvinte },
      alarms: { create: () => toque(), get: () => toque({}), onAlarm: ouvinte }, tabs: {}, action: {},
    },
  };
  vm.createContext(ctx);
  vm.runInContext(`${CODIGO}\n;globalThis._rodar = lerFilaDoSite;`, ctx);
  ultima = Date.now();
  ctx._rodar().catch(() => {});
  await new Promise(r => setTimeout(r, 58000 / RAPIDO));
  if (siteMudo) { // o minuto seguinte, com o site de volta
    feito.pedidos.push(...Array(10).fill('-')); ultima = Date.now();
    ctx._rodar().catch(() => {});
    await new Promise(r => setTimeout(r, 58000 / RAPIDO));
  }
  relogios.forEach(t => { clearTimeout(t); clearInterval(t); });
  return feito;
}

test('com a conferência cheia, as 4 buscas do minuto saem e as leituras são entregues', async () => {
  const f = await umMinuto({ anuncios: 8 });
  assert.equal(f.buscas, 4);
  assert.equal(f.lidos, 8);
});

test('anúncio que não abre não segura a mineração', async () => {
  const f = await umMinuto({ anuncios: 5, falhaAnuncio: true });
  assert.equal(f.buscas, 4);
});

test('site que não responde (durante a atualização) não trava a mineração no minuto seguinte', async () => {
  const f = await umMinuto({ anuncios: 2, siteMudo: true });
  assert.equal(f.buscas, 4);
});
