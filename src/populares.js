// Mais pesquisados e mais clicados, para o painel do afiliado (o administrador vê os dele em Painel → Desempenho).
// Só termos com ofertas no ar: qualquer um pode digitar qualquer coisa na busca. Guardado por 10 min; vencido, quem
// pede recebe o guardado enquanto o novo é montado em segundo plano.
const db = require('./db');
require('./buscas-termos'); // cria a tabela de termos
let cache = { em: 0, dados: null };
let montando = null;
async function montar() {
  const busca = require('./busca-ofertas');
  const { lista } = await busca.pronta();
  const termos = db.all('SELECT termo, vezes FROM buscas_termos WHERE vezes >= 2 ORDER BY vezes DESC LIMIT 150');
  const vezes = new Map(termos.map(b => [b.termo, b]));
  const buscados = (await busca.termosComOfertas([...vezes.keys()], 3, 30)).map(t => vezes.get(t));
  const clicados = lista.filter(o => o.link_clicks > 0).sort((a, b) => b.link_clicks - a.link_clicks).slice(0, 30)
    .map(o => ({ id: o.id, produto: o.produto, preco_atual: o.preco_atual, desconto_pct: o.desconto_pct, plataforma: o.plataforma, cliques: o.link_clicks }));
  cache = { em: Date.now(), dados: { buscados, clicados } };
  return cache.dados;
}
async function populares() {
  if (!cache.dados || Date.now() - cache.em > 10 * 60 * 1000) {
    montando ||= montar().finally(() => { montando = null; });
    if (!cache.dados) return montando;
    montando.catch(err => console.error('[POPULARES]', err.message));
  }
  return cache.dados;
}
module.exports = { populares };
