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

test('escolhe pelo tipo, cria o próximo com o tipo pedido e todas as lojas, com foto e mensagens temporárias', async () => {
  settings.set('grupos_auto_limite', '20');
  grupos = [
    { id: '2@g.us', nome: '🛒 Ofertou! #2', admin: true, membros: 18 },  // recebe de tudo
    { id: '3@g.us', nome: '🛒 Ofertou! #3', admin: true, membros: 15 },  // Tecnologia
    { id: '11@g.us', nome: '🛒 Ofertou! #11', admin: true, membros: 10 }, // Moda
  ];
  settings.set('whatsapp_groups', JSON.stringify([{ id: '2@g.us', nome: '#2' }, { id: '3@g.us', nome: '#3', categorias: cats('tecnologia') }, { id: '11@g.us', nome: '#11', categorias: cats('moda') }]));
  await gd.rodada();
  assert.equal(criados.length, 0);
  assert.deepEqual(fotos.sort(), ['11@g.us', '2@g.us', '3@g.us']);
  assert.equal(gd.escolher('tecnologia').nome, '🛒 Ofertou! #3', 'tecnologia: o #3 (15) ou o que recebe de tudo (18)');
  assert.equal(gd.escolher('moda').nome, '🛒 Ofertou! #11');
  assert.equal(gd.escolher('pets').nome, '🛒 Ofertou! #2', 'sem grupo do tipo: o que recebe de tudo');
  assert.equal(gd.escolher('inventado').nome, '🛒 Ofertou! #11', 'tipo desconhecido: qualquer grupo, o mais vazio');
  // Tecnologia enche: #3 e #2 chegam a 20 em média
  for (let i = 0; i < 6; i++) gd.escolher('tecnologia');
  await new Promise(r => setTimeout(r, 50));
  await gd.rodada();
  assert.deepEqual(criados, ['🛒 Ofertou! #12']);
  const novo = destinos().find(d => d.id === '900@g.us');
  assert.deepEqual(novo.categorias, cats('tecnologia'));
  assert.deepEqual(novo.lojas, tg.listarLojas().map(l => l.id));
  assert.equal(gd.escolher('tecnologia').nome, '🛒 Ofertou! #12', 'o grupo novo, vazio, passa a receber quem gosta de tecnologia');
  assert.equal(gd.escolher('moda').nome, '🛒 Ofertou! #11', 'moda continua no grupo de moda');
  const r = gd.resumo();
  assert.equal(r.grupos.length, 4);
  assert.deepEqual(r.grupos.find(g => g.numero === 12).tipos, ['Tecnologia']);
  assert.ok(r.grupos.every(g => g.foto && g.convite && g.temporarias));
  assert.ok(temporarias.every(([, s]) => s === 7 * 24 * 3600));
});

test('com a distribuição desligada, o botão continua com o link de antes', () => {
  settings.set('grupos_auto_ativo', '0');
  assert.equal(gd.escolher('moda'), null);
  settings.set('grupos_auto_ativo', '1');
});
