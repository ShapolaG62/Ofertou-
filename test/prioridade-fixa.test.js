// Prioridade fixa da mineração: os termos do painel entram na frente em todas as rodadas, sem repetir.
const os = require('os');
const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'ofertou-prio-'));
process.env.DISABLE_MINER = '1';
const settings = require('../src/settings');
const miner = require('../src/miner');

test('termos fixos vão na frente, com a categoria indicada, sem duplicar o lote', () => {
  settings.set('mineracao_prioridade', 'Impressora 3D | informatica\n\ncelular\nfilamento pla | informatica');
  const r = miner._comPrioridade([{ query: 'geladeira', cat: 'casa' }, { query: 'celular', cat: 'celulares' }]);
  assert.deepEqual(r.map(t => t.query), ['impressora 3d', 'celular', 'filamento pla', 'geladeira']);
  assert.equal(r[0].cat, 'informatica');
  assert.ok(r[0].prioridade && !r[3].prioridade);
});

test('lista vazia: o lote segue igual', () => {
  settings.set('mineracao_prioridade', '');
  const lote = [{ query: 'geladeira', cat: 'casa' }];
  assert.deepEqual(miner._comPrioridade(lote), lote);
});
