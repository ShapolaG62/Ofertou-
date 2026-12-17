// Nos primeiros minutos depois de ligar, descobre qual parte do código segurou o site e mostra na janela:
//   [LENTO] origem: 870 ms  parse (stores/amazon.js:21) < search (stores/amazon.js:60)
// Só amostras de qual função está rodando (nenhum dado de visitante). Depois se desliga sozinho, para não pesar.
const path = require('path');
const MINUTOS = 15;
const AMOSTRA_US = 10000;
const MINIMO_MS = 300;
const RAIZ = path.join(__dirname, '..').replace(/\\/g, '/').toLowerCase();

// Do perfil do V8: o maior trecho sem descanso e as funções do site que mais ocuparam esse trecho
function maiorTrecho(perfil) {
  const nos = new Map(perfil.nodes.map(n => [n.id, n]));
  for (const n of perfil.nodes) for (const f of n.children || []) nos.get(f).pai = n;
  const livre = n => ['(idle)', '(program)', '(root)'].includes(n.callFrame.functionName);
  let melhor = { ms: 0, de: 0, ate: 0 }, ini = -1, soma = 0;
  const fechar = i => { if (ini >= 0 && soma / 1000 > melhor.ms) melhor = { ms: soma / 1000, de: ini, ate: i }; ini = -1; soma = 0; };
  perfil.samples.forEach((id, i) => {
    if (livre(nos.get(id))) return fechar(i);
    if (ini < 0) ini = i;
    soma += perfil.timeDeltas[i];
  });
  fechar(perfil.samples.length);
  const tempo = new Map();
  for (let i = melhor.de; i < melhor.ate; i++) {
    const vistos = new Set();
    for (let n = nos.get(perfil.samples[i]); n; n = n.pai) {
      const { functionName: f, url, lineNumber } = n.callFrame;
      const u = decodeURI(url || '').replace(/^file:\/+/, '').replace(/\\/g, '/');
      let nome = f === '(garbage collector)' ? 'limpeza de memória' : null;
      if (u.toLowerCase().startsWith(RAIZ) && !u.includes('/node_modules/')) nome = `${f || 'função'} (${u.slice(RAIZ.length).replace(/^\/?(src\/)?/, '')}:${lineNumber + 1})`;
      else if (u.includes('/node_modules/')) nome = `biblioteca ${u.split('/node_modules/').pop().split('/').slice(0, u.includes('/node_modules/@') ? 2 : 1).join('/')}`;
      if (!nome || vistos.has(nome)) continue;
      vistos.add(nome);
      tempo.set(nome, (tempo.get(nome) || 0) + perfil.timeDeltas[i] / 1000);
    }
  }
  return { ms: melhor.ms, funcoes: [...tempo].sort((a, b) => b[1] - a[1]).slice(0, 5) };
}

async function iniciar(minutos = MINUTOS) {
  const s = new (require('inspector').Session)();
  s.connect();
  const pedir = (m, p) => new Promise((ok, erro) => s.post(m, p, (e, r) => (e ? erro(e) : ok(r))));
  try {
    await pedir('Profiler.enable');
    await pedir('Profiler.setSamplingInterval', { interval: AMOSTRA_US });
    for (let i = 0; i < minutos; i++) {
      await pedir('Profiler.start');
      await new Promise(r => setTimeout(r, 60000).unref());
      const { ms, funcoes } = maiorTrecho((await pedir('Profiler.stop')).profile);
      if (ms >= MINIMO_MS) console.log(`[LENTO] origem: ${Math.round(ms)} ms  ${funcoes.map(([n, t]) => `${n} ${Math.round(t)}`).join(' < ') || 'fora do código do site'}`);
    }
  } finally { s.disconnect(); }
}

module.exports = { iniciar, maiorTrecho };
