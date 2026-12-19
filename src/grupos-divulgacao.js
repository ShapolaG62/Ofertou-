// Grupos de divulgação: os grupos do WhatsApp do site com o mesmo nome e um número ("🛒 Ofertou! #1", "#2"...).
//  • Quem clica em "Grupo de ofertas" (no site ou em /grupo) vai para o grupo com menos gente, para todos encherem juntos.
//  • Quando todos chegam no limite (padrão: 250 pessoas), o site cria o próximo ("#12") com a mesma descrição, o mesmo
//    ajuste de "só administradores enviam" e os mesmos tipos de produto e lojas de postagem do grupo anterior.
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
  try { return { convites: {}, cliques: {}, membros: {}, fotos: {}, temporarias: {}, ...JSON.parse(settings.get(ESTADO) || '{}') }; } catch { return { convites: {}, cliques: {}, membros: {}, fotos: {}, temporarias: {} }; }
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

// Na média, os grupos chegaram no limite de pessoas?
const precisaDeNovo = () => grupos.length > 0 && grupos.reduce((a, g) => a + estimado(g), 0) / grupos.length >= limite();

// Quem clicou agora: o grupo com menos gente (empate: o de número menor). null = sem grupo pronto (usa o link antigo).
function escolher() {
  if (!ligado()) return null;
  st ||= estado();
  if (Date.now() - carregadoEm > ATUALIZAR_MS) rodada();
  const prontos = grupos.filter(g => st.convites[g.id]?.link);
  if (!prontos.length) return null;
  const g = prontos.reduce((a, b) => (estimado(b) < estimado(a) ? b : a));
  st.cliques[g.id] = (st.cliques[g.id] || 0) + 1;
  guardar();
  if (precisaDeNovo()) rodada(); // na média, os grupos chegaram no limite: cria o próximo em segundo plano
  return { nome: g.nome, link: st.convites[g.id].link };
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
    if (precisaDeNovo()) await criarProximo(sock, lista);
    await trocarFotos(sock);
    await ligarTemporarias(sock);
    ultimoErro = null;
  } catch (err) {
    pausaAte = Date.now() + ESPERA_ERRO_MS;
    throw new Error(`o WhatsApp recusou (${err.message}); tento de novo em 2 horas`);
  }
}

async function criarProximo(sock, lista) {
  const proprio = require('./whatsapp-proprio');
  const ultimo = lista[lista.length - 1];
  const nome = `${baseAtual} #${ultimo.numero + 1}`;
  const g = await sock.groupCreate(nome, []);
  log(`os grupos chegaram, em média, a ${limite()} pessoas: criado "${nome}"`);
  proprio.gruposMudaram(DONO);
  await espera(PAUSA_MS ? 3000 : 0);
  // Igual ao anterior: descrição, quem pode enviar e o que recebe das postagens
  if (ultimo.descricao) await sock.groupUpdateDescription(g.id, ultimo.descricao).catch(err => log(`descrição de "${nome}": ${err.message}`));
  if (ultimo.so_admins_falam) await sock.groupSettingUpdate(g.id, 'announcement').catch(err => log(`ajuste de "${nome}": ${err.message}`));
  const destinos = require('./whatsapp').gruposEscolhidos(settings.getAll());
  const modelo = destinos.find(x => x.id === ultimo.id);
  if (modelo && !destinos.some(x => x.id === g.id)) {
    settings.set('whatsapp_groups', JSON.stringify([...destinos, { ...modelo, id: g.id, nome }]));
  }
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
    ativo: ligado(), nome: nomeBase() || baseAtual, nome_automatico: !nomeBase(), limite: limite(), conectado: proprio.status(DONO)?.conectado,
    trabalhando: Boolean(trabalhando), erro: ultimoErro, pausado_ate: pausaAte > Date.now() ? new Date(pausaAte).toISOString() : null,
    lido_em: carregadoEm ? new Date(carregadoEm).toISOString() : null,
    grupos: grupos.map(g => ({ nome: g.nome, numero: g.numero, membros: g.membros, entradas: st.cliques[g.id] || 0, estimado: estimado(g),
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

const _paraTestes = ({ lista, estado: e, pausa } = {}) => { if (pausa !== undefined) PAUSA_MS = pausa; if (lista) { grupos = lista; carregadoEm = Date.now(); } if (e) st = { convites: {}, cliques: {}, membros: {}, fotos: {}, temporarias: {}, ...e }; };

module.exports = { escolher, rodada, resumo, iniciar, daSerie, baseDa, precisaDeNovo, _paraTestes };
