// Grupos de divulgação: quem clica escolhe do que gosta e vai para o grupo desse tipo com menos gente; quando os grupos
// do tipo chegam, em média, ao limite, nasce o próximo já com 1 a 3 tipos e todas as lojas.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'gp-grupos-div-'));
const settings = require('../src/settings');
const proprio = require('../src/whatsapp-proprio');
const gd = require('../src/grupos-divulgacao');
const tg = require('../src/temas-grupos');

const fotos = [], criados = [], temporarias = [];
let grupos = [];
const sock = {
  groupInviteCode: async id => `conv${id.replace(/\D/g, '')}aaaaaaaa`,
  groupCreate: async nome => { const id = `${900 + criados.length}@g.us`; criados.push(nome); grupos.push({ id, nome, membros: 1, admin: true }); return { id, subject: nome }; },
  groupUpdateDescription: async () => {}, groupSettingUpdate: async () => {},
  updateProfilePicture: async id => { fotos.push(id); },
  groupToggleEphemeral: async (id, s) => { temporarias.push([id, s]); },
};
proprio.status = () => ({ conectado: true });
proprio.carregarGrupos = async () => grupos;
proprio.socket = () => sock;
proprio.gruposMudaram = () => {};
gd._paraTestes({ pausa: 0 });
const cats = id => tg.listar().find(t => t.id === id).categorias;
const destinos = () => JSON.parse(settings.get('whatsapp_groups'));

test('descobre a série pelo nome com # e ignora grupos de que não é administrador', () => {
  const lista = [
    { id: '1@g.us', nome: '🛒 Ofertou!', admin: true, membros: 900 },
    { id: '2@g.us', nome: '🛒 Ofertou! #2', admin: true, membros: 10 },
    { id: '3@g.us', nome: '🛒 Ofertou! #3', admin: true, membros: 5 },
    { id: '4@g.us', nome: 'Outro #1', admin: true, membros: 5 },
    { id: '5@g.us', nome: '🛒 Ofertou! #9', admin: false, membros: 0 },
  ];
  assert.equal(gd.baseDa(lista), '🛒 Ofertou!');
  assert.deepEqual(gd.daSerie(lista).map(g => g.numero), [2, 3]);
});

test('cada pacote tem de 1 a 3 tipos que existem', () => {
  const ids = tg.listar().map(t => t.id);
  for (const id of ids) {
    const p = gd.PACOTES[id];
    assert.ok(p && p.length >= 1 && p.length <= 3 && p[0] === id && p.every(x => ids.includes(x)), id);
  }
});

test('no limite nasce outro grupo com os mesmos tipos, mas o grupo só sai da lista quando não cabe mais ninguém', async () => {
  settings.set('grupos_auto_limite', '20');
  grupos = [
    { id: '2@g.us', nome: '🛒 Ofertou! #2', admin: true, membros: 18 },    // recebe de tudo
    { id: '3@g.us', nome: '🛒 Ofertou! #3', admin: true, membros: 15 },    // Tecnologia
    { id: '11@g.us', nome: '🛒 Ofertou! #11', admin: true, membros: 20 },  // Moda e Beleza, no limite
    { id: '7@g.us', nome: '🛒 Ofertou! #7', admin: true, membros: 1024 },  // Tecnologia, sem lugar
  ];
  settings.set('whatsapp_groups', JSON.stringify([{ id: '2@g.us', nome: '#2' }, { id: '3@g.us', nome: '#3', categorias: cats('tecnologia') },
    { id: '11@g.us', nome: '#11', categorias: [...cats('moda'), ...cats('beleza')] }, { id: '7@g.us', nome: '#7', categorias: cats('tecnologia') }]));
  gd._paraTestes({ estado: { separados: { '2@g.us': true } } }); // o dono deixou o #2 recebendo de tudo depois da separação
  await gd.rodada();
  // O #11 chegou no limite e não há outro igual abaixo dele: nasce o #12 com os mesmos tipos e todas as lojas.
  // O #7 (Tecnologia) está cheio, mas o #3 também envia Tecnologia e está abaixo do limite: não cria.
  assert.deepEqual(criados, ['🛒 Ofertou! #12']);
  const novo = destinos().find(d => d.id === '900@g.us');
  assert.deepEqual(novo.categorias, [...cats('moda'), ...cats('beleza')]);
  assert.deepEqual(novo.lojas, tg.listarLojas().map(l => l.id));
  const lista = gd.paraPagina();
  assert.deepEqual(lista.map(g => g.numero), [2, 3, 12, 11], 'o #11 no limite continua (depois dos abaixo do limite); o #7 com 1024 sai');
  assert.deepEqual(lista.find(g => g.numero === 3).tipos.map(t => t.nome), ['Tecnologia']);
  assert.deepEqual(lista.find(g => g.numero === 2).tipos, [], 'sem tipo: ofertas de tudo');
  assert.deepEqual(lista.find(g => g.numero === 12).tipos.map(t => t.nome), ['Moda', 'Beleza e saúde']);
  assert.equal(gd.escolherGrupo(11).nome, '🛒 Ofertou! #11', 'no limite, ainda recebe quem escolher ele');
  assert.equal(gd.escolherGrupo(7).nome, '🛒 Ofertou! #3', 'sem lugar: vai para o aberto que envia o mesmo');
  assert.ok(lista.every(g => g.foto === `/grupo/foto/${g.numero}.jpg`), 'cada grupo com a foto dele');
  assert.equal(lista.find(g => g.numero === 12).nome, '🛒 Ofertou! #12', 'nome exato do grupo');
  // Cliques não lotam nem criam grupo: só a contagem real do WhatsApp
  for (let i = 0; i < 50; i++) gd.escolherGrupo(2);
  await new Promise(r => setTimeout(r, 50));
  await gd.rodada();
  assert.equal(criados.length, 1, 'abrir o link muitas vezes não cria grupo');
  // O #2 (de tudo) chega de verdade no limite: continua na lista e nasce um grupo com 1 a 3 tipos
  grupos.find(g => g.id === '2@g.us').membros = 20;
  await gd.rodada();
  assert.ok(gd.paraPagina().some(g => g.numero === 2));
  assert.equal(criados.length, 2);
  assert.ok(destinos().find(d => d.id === '901@g.us').categorias.length > 0, 'nasce já com tipos');
  await gd.rodada();
  assert.equal(criados.length, 2, 'não cria de novo para o mesmo grupo');
  const r = gd.resumo();
  assert.ok(r.grupos.every(g => g.foto && g.convite && g.temporarias));
  assert.ok(temporarias.every(([, s]) => s === 7 * 24 * 3600));
});

test('grupos que recebiam de tudo ficam com um tipo ou tipos que combinam, uma vez só', async () => {
  const antes = grupos, salvosAntes = settings.get('whatsapp_groups');
  const todas = tg.listar().flatMap(t => t.categorias);
  grupos = Array.from({ length: 11 }, (_, i) => ({ id: `${500 + i}@g.us`, nome: `🛒 Ofertou! #${i + 1}`, admin: true, membros: 5 }));
  settings.set('repost_por_tipo', '0');
  settings.set('whatsapp_groups', JSON.stringify([...grupos.map(g => ({ id: g.id, nome: g.nome, categorias: todas, lojas: ['amazon'] })), { id: '77@g.us', nome: 'Outro grupo', categorias: todas }]));
  gd._paraTestes({ lista: [], estado: {} });
  await gd.rodada();
  const lista = gd.paraPagina();
  assert.equal(lista.length, 11);
  assert.ok(lista.every(g => g.tipos.length >= 1 && g.tipos.length <= 3));
  assert.deepEqual(new Set(lista.flatMap(g => g.tipos.map(t => t.nome))), new Set(tg.listar().map(t => t.nome)), 'nenhum tipo fica sem grupo');
  assert.deepEqual(destinos()[0], { id: '500@g.us', nome: '🛒 Ofertou! #1', categorias: cats('tecnologia'), lojas: ['amazon'] }, 'as lojas não mudam');
  assert.equal(destinos().find(d => d.id === '77@g.us').categorias.length, todas.length, 'grupo fora da série não muda');
  assert.equal(settings.get('repost_por_tipo'), '1');
  // O que o dono marcar depois vale
  settings.set('whatsapp_groups', JSON.stringify(destinos().map(d => (d.id === '500@g.us' ? { ...d, categorias: todas } : d))));
  await gd.rodada();
  assert.equal(destinos()[0].categorias.length, todas.length);
  grupos = antes; settings.set('whatsapp_groups', salvosAntes); gd._paraTestes({ lista: [], estado: {} });
  await gd.rodada();
});

test('o mesmo aparelho conta um clique a cada 30 minutos', () => {
  const antes = gd.resumo().grupos.find(g => g.numero === 3).entradas;
  gd.escolherGrupo(3, '200.1.1.1'); gd.escolherGrupo(3, '200.1.1.1'); gd.escolherGrupo(3, '200.1.1.1');
  gd.escolherGrupo(3, '200.1.1.2');
  assert.equal(gd.resumo().grupos.find(g => g.numero === 3).entradas, antes + 2);
});

test('com a distribuição desligada, o botão continua com o link de antes', () => {
  settings.set('grupos_auto_ativo', '0');
  assert.equal(gd.escolher('moda'), null);
  settings.set('grupos_auto_ativo', '1');
});
