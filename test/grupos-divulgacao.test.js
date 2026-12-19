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

test('lista só os grupos abertos com o que enviam; grupo lotado sai e nasce o próximo com os mesmos tipos', async () => {
  settings.set('grupos_auto_limite', '20');
  grupos = [
    { id: '2@g.us', nome: '🛒 Ofertou! #2', admin: true, membros: 18 },  // recebe de tudo
    { id: '3@g.us', nome: '🛒 Ofertou! #3', admin: true, membros: 15 },  // Tecnologia
    { id: '11@g.us', nome: '🛒 Ofertou! #11', admin: true, membros: 20 }, // Moda, já lotado
  ];
  settings.set('whatsapp_groups', JSON.stringify([{ id: '2@g.us', nome: '#2' }, { id: '3@g.us', nome: '#3', categorias: cats('tecnologia') }, { id: '11@g.us', nome: '#11', categorias: [...cats('moda'), ...cats('beleza')] }]));
  await gd.rodada();
  // O #11 lotado de Moda e Beleza não tem outro aberto igual: nasce o #12 com os mesmos tipos e todas as lojas
  assert.deepEqual(criados, ['🛒 Ofertou! #12']);
  const novo = destinos().find(d => d.id === '900@g.us');
  assert.deepEqual(novo.categorias, [...cats('moda'), ...cats('beleza')]);
  assert.deepEqual(novo.lojas, tg.listarLojas().map(l => l.id));
  assert.deepEqual(fotos.sort(), ['11@g.us', '2@g.us', '3@g.us', '900@g.us']);
  const lista = gd.paraPagina();
  assert.deepEqual(lista.map(g => g.numero), [2, 3, 12], 'o lotado não aparece');
  assert.deepEqual(lista.find(g => g.numero === 3).tipos.map(t => t.nome), ['Tecnologia']);
  assert.deepEqual(lista.find(g => g.numero === 2).tipos, [], 'sem tipo: ofertas de tudo');
  assert.deepEqual(lista.find(g => g.numero === 12).tipos.map(t => t.nome), ['Moda', 'Beleza e saúde']);
  assert.equal(gd.escolherGrupo(3).nome, '🛒 Ofertou! #3', 'vai para o grupo que tocou');
  assert.equal(gd.escolherGrupo(11).nome, '🛒 Ofertou! #12', 'tocou num que lotou: vai para o aberto que envia o mesmo');
  // O #2 (de tudo) lota: sai da lista e nasce um grupo com 1 a 3 tipos
  gd.escolherGrupo(2); gd.escolherGrupo(2);
  assert.ok(!gd.paraPagina().some(g => g.numero === 2));
  await new Promise(r => setTimeout(r, 50));
  await gd.rodada();
  assert.equal(criados.length, 2);
  const outro = destinos().find(d => d.id === '901@g.us');
  assert.ok(outro.categorias.length > 0, 'nasce já com tipos');
  await gd.rodada();
  assert.equal(criados.length, 2, 'não cria de novo para o mesmo grupo lotado');
  const r = gd.resumo();
  assert.ok(r.grupos.every(g => g.foto && g.convite && g.temporarias));
  assert.ok(temporarias.every(([, s]) => s === 7 * 24 * 3600));
});

test('com a distribuição desligada, o botão continua com o link de antes', () => {
  settings.set('grupos_auto_ativo', '0');
  assert.equal(gd.escolher('moda'), null);
  settings.set('grupos_auto_ativo', '1');
});
