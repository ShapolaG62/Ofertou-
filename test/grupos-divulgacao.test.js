// Grupos de divulgação: quem clica vai para o grupo com # que tem menos gente; na média do limite, nasce o próximo.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'gp-grupos-div-'));
const settings = require('../src/settings');
const proprio = require('../src/whatsapp-proprio');
const gd = require('../src/grupos-divulgacao');

// WhatsApp de mentira: grupos do número, convites, criação e fotos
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

test('distribui para o grupo com menos gente, cria o próximo na média do limite e põe a foto em todos', async () => {
  settings.set('grupos_auto_limite', '20');
  grupos = [
    { id: '2@g.us', nome: '🛒 Ofertou! #2', admin: true, membros: 18 },
    { id: '3@g.us', nome: '🛒 Ofertou! #3', admin: true, membros: 15 },
    { id: '11@g.us', nome: '🛒 Ofertou! #11', admin: true, membros: 16 },
  ];
  await gd.rodada();
  assert.equal(criados.length, 0);
  assert.deepEqual(fotos.sort(), ['11@g.us', '2@g.us', '3@g.us']);
  const escolhidos = [];
  for (let i = 0; i < 6; i++) escolhidos.push(gd.escolher().nome);
  // 15 → 16 no #3, empata com o #11, e os dois vão subindo juntos; o #2 (18) só recebe quando os outros chegam nele
  assert.deepEqual(escolhidos, ['🛒 Ofertou! #3', '🛒 Ofertou! #3', '🛒 Ofertou! #11', '🛒 Ofertou! #3', '🛒 Ofertou! #11', '🛒 Ofertou! #2']);
  assert.equal(gd.precisaDeNovo(), false);
  for (let i = 0; i < 8; i++) gd.escolher(); // média chega em 20
  await new Promise(r => setTimeout(r, 50));
  await gd.rodada();
  assert.deepEqual(criados, ['🛒 Ofertou! #12']);
  assert.ok(fotos.includes('900@g.us'), 'o grupo novo também ganha a foto da Capi');
  assert.equal(gd.escolher().nome, '🛒 Ofertou! #12', 'o grupo novo, vazio, passa a receber');
  const r = gd.resumo();
  assert.equal(r.nome, '🛒 Ofertou!');
  assert.equal(r.grupos.length, 4);
  assert.ok(r.grupos.every(g => g.foto && g.convite && g.temporarias));
  assert.equal(temporarias.length, 4, 'cada grupo liga as mensagens temporárias uma vez só');
  assert.ok(temporarias.every(([, s]) => s === 7 * 24 * 3600));
});

test('com a distribuição desligada, o botão continua com o link de antes', () => {
  settings.set('grupos_auto_ativo', '0');
  assert.equal(gd.escolher(), null);
  settings.set('grupos_auto_ativo', '1');
});
