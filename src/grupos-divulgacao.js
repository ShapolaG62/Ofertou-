// Grupos de divulgação: os grupos do WhatsApp do site com o mesmo nome e um número ("🛒 Ofertou! #1", "#2"...).
//  • Quem clica em "Grupo de ofertas" (no site ou em /grupo) vai para o grupo com menos gente, para todos encherem juntos.
//  • A página /grupo lista os grupos abertos ("Grupo 2", "Grupo 3"…) com o que cada um envia; a pessoa toca no que quer.
//  • Grupo que chega no limite (padrão: 250 pessoas) continua na lista e só sai quando não cabe mais ninguém (1024, o
//    máximo do WhatsApp). Se nenhum outro grupo abaixo do limite envia o mesmo, o site cria o próximo ("#12") com a mesma descrição e o mesmo ajuste de "só administradores enviam", já marcado nos Grupos de
//    destino com os mesmos tipos de produto (grupo sem tipo: 1 a 3 tipos, ver PACOTES) e todas as lojas.
//  • Todos os grupos ficam com a foto da Capi (public/images/capi-grupo.jpg) e com mensagens temporárias de 7 dias.
// Painel → Redes sociais → WhatsApp → Distribuição automática. Sem o WhatsApp conectado, o botão continua levando
// para a lista da Página do grupo ou para o link principal (src/grupos-convite.js).
const fs = require('fs');
const path = require('path');
const db = require('./db');
const settings = require('./settings');

const DONO = 'site';
const ESTADO = 'grupos_auto_estado'; // { convites: { id: { link, em } }, cliques: { id: n }, membros: { id: n }, fotos: { id: versao } }
const FOTO = path.join(__dirname, '..', 'public', 'images', 'capi-grupo.jpg');
const VERSAO_FOTO = 'capi-1'; // mudar aqui (e a imagem) troca a foto de todos os grupos de novo
const TEMPORARIAS_S = 7 * 24 * 3600; // mensagens temporárias: 7 dias
const ATUALIZAR_MS = 5 * 60000;
const CONVITE_MS = 24 * 3600000;
let PAUSA_MS = 20000;            // entre uma ação e outra no WhatsApp (criar grupo, trocar foto, pedir convite)
const ESPERA_ERRO_MS = 2 * 3600000; // o WhatsApp recusou: espera antes de tentar de novo

const log = m => console.log(`[GRUPOS] ${m}`);
const espera = ms => new Promise(r => { const t = setTimeout(r, ms); t.unref?.(); });
const ligado = () => settings.get('grupos_auto_ativo') !== '0';
const limite = () => Math.min(Math.max(parseInt(settings.get('grupos_auto_limite'), 10) || 250, 20), 1000);
const nomeBase = () => String(settings.get('grupos_auto_nome') || '').replace(/\s*#\d+\s*$/, '').trim();
function estado() {
  try { return { convites: {}, cliques: {}, membros: {}, fotos: {}, temporarias: {}, falta: {}, escolhas: {}, substituidos: {}, ...JSON.parse(settings.get(ESTADO) || '{}') }; } catch { return { convites: {}, cliques: {}, membros: {}, fotos: {}, temporarias: {}, falta: {}, escolhas: {}, substituidos: {} }; }
}
let st = null;
const guardar = () => settings.set(ESTADO, JSON.stringify(st));

let grupos = [];           // [{ id, nome, numero, membros }] do último carregamento
let carregadoEm = 0;
let trabalhando = null;    // a rodada em segundo plano (uma por vez)
let pausaAte = 0;          // depois de uma recusa do WhatsApp
let ultimoErro = null;

const partes = nome => /^(.*?)\s*#(\d+)\s*$/.exec(String(nome));
// Nome da série: o do painel ou, vazio, o nome com "#" que mais se repete nos grupos que este número administra
function baseDa(lista) {
  if (nomeBase()) return nomeBase();
  const conta = new Map();
  for (const g of lista) { const m = g.admin && partes(g.nome); if (m && m[1].trim()) conta.set(m[1].trim(), (conta.get(m[1].trim()) || 0) + 1); }
  return [...conta].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
}
let baseAtual = '';
// Grupos do número com o nome base e "#número", em que ele é administrador
function daSerie(lista, base = baseDa(lista)) {
  const b = String(base).toLowerCase();
  if (!b) return [];
  return lista.filter(g => g.admin).map(g => {
    const m = partes(g.nome);
    return m && m[1].trim().toLowerCase() === b ? { id: g.id, nome: g.nome, numero: Number(m[2]), membros: Number(g.membros) || 0, descricao: g.descricao, so_admins_falam: g.so_admins_falam } : null;
  }).filter(Boolean).sort((a, b) => a.numero - b.numero);
}

// Gente em cada grupo: o que o WhatsApp informou na última leitura + quem clicou depois dela
const estimado = g => g.membros + (st?.cliques[g.id] || 0);

// ── Proteção: os cliques só servem para dividir as pessoas entre os grupos. Lotar, sair da lista e criar grupo novo
// dependem só da contagem real do WhatsApp; assim, ninguém faz o site criar grupos (e arriscar o número) abrindo o
// link muitas vezes. Cada aparelho (IP) conta um clique a cada 30 minutos, e no máximo 3 grupos novos por dia.
const CLIQUE_POR_IP_MS = 30 * 60000;
const CRIAR_MAX_DIA = 3;
const cliquesPorIp = new Map(); // ip → quando contou o último clique
function contarClique(g, ip) {
  const agora = Date.now();
  if (ip) {
    if (agora - (cliquesPorIp.get(ip) || 0) < CLIQUE_POR_IP_MS) return false;
    cliquesPorIp.set(ip, agora);
    if (cliquesPorIp.size > 50000) for (const [k, t] of cliquesPorIp) if (agora - t >= CLIQUE_POR_IP_MS) cliquesPorIp.delete(k);
  }
  st.cliques[g.id] = (st.cliques[g.id] || 0) + 1;
  return true;
}
const criadosHoje = () => (st.criacoes || []).filter(t => Date.now() - t < 24 * 3600000);

// ── Tipos de produto (os mesmos dos Grupos de destino, src/temas-grupos.js) ──
const TEMAS = () => require('./temas-grupos').listar();
// Grupo novo de um tipo: vem só com ele ou com os que combinam
const PACOTES = {
  tecnologia: ['tecnologia'], casa: ['casa', 'alimentos'], automoveis: ['automoveis', 'ferramentas'],
  moda: ['moda', 'beleza'], beleza: ['beleza', 'moda'], esporte: ['esporte'], bebes: ['bebes'],
  pets: ['pets'], ferramentas: ['ferramentas', 'automoveis'], alimentos: ['alimentos', 'casa'],
};
// Divisão dos grupos que recebiam de tudo (na ordem do número): um tipo só ou tipos que combinam. Todos os tipos
// aparecem; os com mais ofertas aparecem em dois grupos. Alimentos tem poucas ofertas por dia, por isso vai com Casa.
const DIVISAO = [
  ['tecnologia'], ['casa', 'alimentos'], ['moda'], ['beleza'], ['esporte'], ['ferramentas', 'automoveis'],
  ['bebes'], ['pets'], ['tecnologia'], ['moda', 'beleza'], ['casa', 'ferramentas'],
];
const MAXIMO_TIPOS = 3; // mais que isso (ou nenhum marcado) = grupo misturado
const misturado = temas => !temas.length || temas.length > MAXIMO_TIPOS;
const temaValido = t => (TEMAS().some(x => x.id === t) ? t : null);
const destinos = () => new Map(require('./whatsapp').gruposEscolhidos(settings.getAll()).map(d => [String(d.id), d]));
// Tipos marcados no grupo (nos Grupos de destino). Vazio = recebe de tudo.
function temasDoGrupo(g, mapa = destinos()) {
  const cats = mapa.get(g.id)?.categorias || [];
  return TEMAS().filter(t => t.categorias.some(c => cats.includes(c))).map(t => t.id);
}
// Separa os tipos entre os grupos misturados da série. Cada grupo passa por aqui uma vez só: o que for marcado depois em
// "Grupos de destino" vale. Grupo que já tem de 1 a 3 tipos fica como está; as lojas marcadas não mudam.
function separarTipos(lista) {
  st.separados ||= {};
  const salvos = require('./whatsapp').gruposEscolhidos(settings.getAll());
  const mapa = new Map(salvos.map(d => [String(d.id), d]));
  const daVez = lista.filter(g => mapa.has(g.id) && !st.separados[g.id]);
  if (!daVez.length) return;
  const chave = temas => [...temas].sort().join(',');
  let livres = [...DIVISAO];
  const usar = temas => { const i = livres.findIndex(d => chave(d) === chave(temas)); if (i >= 0) livres.splice(i, 1); };
  for (const g of lista) { const t = temasDoGrupo(g, mapa); if (mapa.has(g.id) && !misturado(t)) usar(t); }
  const feitos = [];
  for (const g of daVez) {
    st.separados[g.id] = true;
    if (!misturado(temasDoGrupo(g, mapa))) continue;
    if (!livres.length) livres = [...DIVISAO];
    const temas = livres.shift();
    mapa.get(g.id).categorias = TEMAS().filter(t => temas.includes(t.id)).flatMap(t => t.categorias);
    feitos.push(`#${g.numero} ${temas.join(' + ')}`);
  }
  if (feitos.length) {
    settings.set('whatsapp_groups', JSON.stringify(salvos));
    settings.set('repost_por_tipo', '1'); // a repostagem também respeita os tipos de cada grupo
    log(`tipos separados: ${feitos.join(', ')}`);
  }
  guardar();
}
// Grupos que servem para quem gosta deste tipo: os do tipo e os que recebem de tudo. Sem tipo: todos.
function candidatos(tema, mapa = destinos()) {
  const prontos = grupos.filter(g => st.convites[g.id]?.link);
  if (!tema) return prontos;
  const servem = prontos.filter(g => { const t = temasDoGrupo(g, mapa); return !t.length || t.includes(tema); });
  return servem.length ? servem : prontos;
}
const media = lista => (lista.length ? lista.reduce((a, g) => a + g.membros, 0) / lista.length : 0); // contagem real

// Quem clicou agora: o grupo com menos gente entre os que servem (empate: o de número menor). null = sem grupo pronto.
function escolher(temaPedido = null, ip = null) {
  if (!ligado()) return null;
  st ||= estado();
  if (Date.now() - carregadoEm > ATUALIZAR_MS) rodada();
  const tema = temaValido(temaPedido);
  const mapa = destinos();
  const lista = candidatos(tema, mapa);
  if (!lista.length) return null;
  const g = lista.reduce((a, b) => (estimado(b) < estimado(a) ? b : a));
  const contou = contarClique(g, ip);
  const chave = tema || 'geral';
  st.escolhas[chave] = (st.escolhas[chave] || 0) + 1;
  // Na média, os grupos deste tipo chegaram no limite: cria o próximo em segundo plano
  if (media(lista) >= limite()) { st.falta[chave] = (st.falta[chave] || 0) + 1; rodada(); }
  if (contou) guardar(); // clique repetido do mesmo aparelho não grava nada
  return { nome: g.nome, link: st.convites[g.id].link };
}

// Cabe mais gente? O WhatsApp aceita até 1024 pessoas por grupo; só aí o grupo sai da lista
const MAXIMO_WHATSAPP = 1024;
const aberto = g => g.membros < MAXIMO_WHATSAPP;
// Já passou do limite do painel (250)? Então é hora de existir outro grupo igual
const noLimite = g => g.membros >= limite();
const assinatura = (g, mapa) => temasDoGrupo(g, mapa).sort().join(',');

// Lista da página /grupo: os grupos com convite em que ainda cabe gente, com o que cada um envia
function paraPagina() {
  if (!ligado()) return [];
  st ||= estado();
  if (Date.now() - carregadoEm > ATUALIZAR_MS) rodada();
  const mapa = destinos();
  // Os que ainda não chegaram no limite vêm primeiro, para os grupos novos encherem
  return grupos.filter(g => st.convites[g.id]?.link && aberto(g)).sort((a, b) => noLimite(a) - noLimite(b) || a.numero - b.numero).map(g => ({
    numero: g.numero, nome: g.nome, foto: `/grupo/foto/${g.numero}.jpg`,
    tipos: temasDoGrupo(g, mapa).map(id => TEMAS().find(t => t.id === id)).filter(Boolean).map(t => ({ icone: t.icone, nome: t.nome })),
  }));
}

// A pessoa tocou num grupo da lista. Lotou de vez nesse meio-tempo (ou não existe): vai para um aberto que envia o mesmo.
function escolherGrupo(numero, ip = null) {
  if (!ligado()) return null;
  st ||= estado();
  const mapa = destinos();
  const pedido = grupos.find(g => g.numero === Number(numero) && st.convites[g.id]?.link);
  let g = pedido && aberto(pedido) ? pedido : null;
  if (!g && pedido) g = grupos.filter(x => st.convites[x.id]?.link && aberto(x) && assinatura(x, mapa) === assinatura(pedido, mapa)).sort((a, b) => estimado(a) - estimado(b))[0];
  if (!g) return escolher(null, ip);
  if (contarClique(g, ip)) guardar();
  if (noLimite(g)) rodada(); // chegou no limite: se não houver outro igual abaixo dele, nasce o próximo
  return { nome: g.nome, link: st.convites[g.id].link };
}

// Foto do grupo (a que está no WhatsApp, guardada em disco por 24 horas); null = usar a da Capi. Só grupos da série.
async function fotoDoGrupo(numero) {
  const g = grupos.find(x => x.numero === Number(numero));
  if (!g) return null;
  try { return await require('./whatsapp-proprio').foto(DONO, g.id); } catch { return null; }
}

// Qual grupo criar agora (null = nenhum): um grupo chegou no limite e nenhum outro abaixo do limite envia o mesmo que ele
function tipoParaCriar() {
  const mapa = destinos();
  st.substituidos ||= {};
  const lotado = grupos.filter(g => noLimite(g) && !st.substituidos[g.id])
    .find(g => !grupos.some(x => !noLimite(x) && assinatura(x, mapa) === assinatura(g, mapa)));
  if (lotado) {
    const temas = temasDoGrupo(lotado, mapa);
    if (!misturado(temas)) return { de: lotado, temas };
    // Grupo misturado: o novo nasce com 1 a 3 tipos, do tipo que tem menos grupos abertos (empate: o mais escolhido)
    const abertos = id => grupos.filter(x => !noLimite(x) && temasDoGrupo(x, mapa).includes(id)).length;
    const tema = TEMAS().map(t => t.id).sort((a, b) => abertos(a) - abertos(b) || (st.escolhas[b] || 0) - (st.escolhas[a] || 0))[0];
    return { de: lotado, temas: PACOTES[tema] || [tema] };
  }
  // Quem escolheu um tipo e achou tudo cheio (página antiga, ?tipo=)
  const pedido = Object.keys(st.falta).filter(k => k !== 'geral' && st.falta[k] > 0 && media(candidatos(k, mapa)) >= limite())[0];
  if (pedido) { st.falta[pedido] = 0; return { temas: PACOTES[pedido] || [pedido] }; }
  return null;
}

// Rodada em segundo plano: relê os grupos, pede os convites que faltam, troca as fotos e cria o próximo grupo se precisar
function rodada() {
  if (trabalhando || !ligado()) return trabalhando;
  trabalhando = rodar().catch(err => { ultimoErro = err.message; log(err.message); }).finally(() => { trabalhando = null; });
  return trabalhando;
}
async function rodar() {
  const proprio = require('./whatsapp-proprio');
  if (!proprio.status(DONO)?.conectado) return;
  st ||= estado();
  proprio.gruposMudaram(DONO);
  const todos = await proprio.carregarGrupos(DONO, { todos: true });
  baseAtual = baseDa(todos);
  const lista = daSerie(todos, baseAtual);
  // A contagem do WhatsApp já inclui quem entrou: os cliques recomeçam do zero quando ela muda
  for (const g of lista) {
    if (st.membros[g.id] !== g.membros) { st.membros[g.id] = g.membros; st.cliques[g.id] = 0; }
  }
  grupos = lista;
  carregadoEm = Date.now();
  separarTipos(lista);
  guardar();
  if (Date.now() < pausaAte) return;
  const sock = proprio.socket(DONO);
  try {
    for (const g of lista) {
      const c = st.convites[g.id];
      if (c?.link && Date.now() - c.em < CONVITE_MS) continue;
      const codigo = await sock.groupInviteCode(g.id);
      if (codigo) { st.convites[g.id] = { link: `https://chat.whatsapp.com/${codigo}`, em: Date.now() }; guardar(); }
      await espera(PAUSA_MS ? 1500 : 0);
    }
    const novo = criadosHoje().length < CRIAR_MAX_DIA ? tipoParaCriar() : null;
    if (novo) { await criarProximo(sock, lista, novo.temas); if (novo.de) st.substituidos[novo.de.id] = true; guardar(); }
    await trocarFotos(sock);
    await ligarTemporarias(sock);
    ultimoErro = null;
  } catch (err) {
    pausaAte = Date.now() + ESPERA_ERRO_MS;
    throw new Error(`o WhatsApp recusou (${err.message}); tento de novo em 2 horas`);
  }
}

async function criarProximo(sock, lista, temas) {
  st.criacoes = [...criadosHoje(), Date.now()];
  const proprio = require('./whatsapp-proprio');
  const ultimo = lista[lista.length - 1];
  const nome = `${baseAtual} #${ultimo.numero + 1}`;
  const g = await sock.groupCreate(nome, []);
  log(`um grupo chegou a ${limite()} pessoas: criado "${nome}" (${temas.join(', ')})`);
  proprio.gruposMudaram(DONO);
  await espera(PAUSA_MS ? 3000 : 0);
  // Igual ao anterior: descrição e quem pode enviar
  if (ultimo.descricao) await sock.groupUpdateDescription(g.id, ultimo.descricao).catch(err => log(`descrição de "${nome}": ${err.message}`));
  if (ultimo.so_admins_falam) await sock.groupSettingUpdate(g.id, 'announcement').catch(err => log(`ajuste de "${nome}": ${err.message}`));
  // Já nos Grupos de destino, com os tipos do pacote e todas as lojas marcadas
  const tg = require('./temas-grupos');
  const categorias = tg.listar().filter(t => temas.includes(t.id)).flatMap(t => t.categorias);
  const atuais = require('./whatsapp').gruposEscolhidos(settings.getAll()).filter(x => x.id !== g.id);
  settings.set('whatsapp_groups', JSON.stringify([...atuais, { id: g.id, nome, categorias, lojas: tg.listarLojas().map(l => l.id) }]));
  const codigo = await sock.groupInviteCode(g.id);
  if (codigo) st.convites[g.id] = { link: `https://chat.whatsapp.com/${codigo}`, em: Date.now() };
  st.membros[g.id] = 1; st.cliques[g.id] = 0;
  grupos = [...grupos, { id: g.id, nome, numero: ultimo.numero + 1, membros: 1 }];
  guardar();
  await espera(PAUSA_MS);
}

async function trocarFotos(sock) {
  if (!fs.existsSync(FOTO)) return;
  const pendentes = grupos.filter(g => st.fotos[g.id] !== VERSAO_FOTO);
  if (!pendentes.length) return;
  const foto = fs.readFileSync(FOTO);
  for (const g of pendentes) {
    await sock.updateProfilePicture(g.id, foto);
    st.fotos[g.id] = VERSAO_FOTO;
    guardar();
    log(`foto da Capi no grupo "${g.nome}"`);
    await espera(PAUSA_MS);
  }
}

async function ligarTemporarias(sock) {
  st.temporarias ||= {};
  for (const g of grupos.filter(x => st.temporarias[x.id] !== TEMPORARIAS_S)) {
    await sock.groupToggleEphemeral(g.id, TEMPORARIAS_S);
    st.temporarias[g.id] = TEMPORARIAS_S;
    guardar();
    log(`mensagens temporárias de 7 dias no grupo "${g.nome}"`);
    await espera(PAUSA_MS ? 5000 : 0);
  }
}

// Painel: os grupos da série, quanta gente cada um tem e o que falta
function resumo() {
  st ||= estado();
  const proprio = require('./whatsapp-proprio');
  return {
    ativo: ligado(), nome: nomeBase() || baseAtual, nome_automatico: !nomeBase(), limite: limite(), maximo: MAXIMO_WHATSAPP, conectado: proprio.status(DONO)?.conectado,
    trabalhando: Boolean(trabalhando), erro: ultimoErro, pausado_ate: pausaAte > Date.now() ? new Date(pausaAte).toISOString() : null,
    lido_em: carregadoEm ? new Date(carregadoEm).toISOString() : null,
    grupos: grupos.map(g => ({ nome: g.nome, tipos: temasDoGrupo(g).map(id => TEMAS().find(t => t.id === id)?.nome).filter(Boolean), numero: g.numero, membros: g.membros, entradas: st.cliques[g.id] || 0, estimado: estimado(g),
      convite: Boolean(st.convites[g.id]?.link), foto: st.fotos[g.id] === VERSAO_FOTO, temporarias: st.temporarias?.[g.id] === TEMPORARIAS_S })),
  };
}

let timer = null;
function iniciar() {
  clearInterval(timer);
  timer = setInterval(rodada, ATUALIZAR_MS);
  timer.unref?.();
  setTimeout(rodada, 60000).unref?.(); // espera o WhatsApp conectar
}

const _paraTestes = ({ lista, estado: e, pausa } = {}) => { if (pausa !== undefined) PAUSA_MS = pausa; if (lista) { grupos = lista; carregadoEm = Date.now(); } if (e) st = { convites: {}, cliques: {}, membros: {}, fotos: {}, temporarias: {}, falta: {}, escolhas: {}, ...e }; };

module.exports = { escolher, escolherGrupo, paraPagina, fotoDoGrupo, FOTO, rodada, resumo, iniciar, daSerie, baseDa, tipoParaCriar, temasDisponiveis: () => TEMAS(), PACOTES, DIVISAO, _paraTestes };
