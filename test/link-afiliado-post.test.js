// As postagens levam o link de afiliado da própria loja, encurtado, e não um endereço do site.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'gp-link-post-'));
const social = require('../src/social');
const envio = require('../src/envio-grupos');
const s = { site_url: 'https://tanoofertou.com.br' };

test('link da loja encurtado; só anúncio de loja parceira e produto da empresa passam pelo site', () => {
  assert.equal(social.postLink({ id: 1, store_id: 'amazon', affiliate_url: 'https://www.amazon.com.br/Fone-JBL/dp/B084VTPW2W/ref=sr_1?tag=ofertasdogp-20' }, s),
    'https://www.amazon.com.br/dp/B084VTPW2W?tag=ofertasdogp-20');
  assert.equal(social.postLink({ id: 2, store_id: 'shopee', affiliate_url: 'https://s.shopee.com.br/7AflwkNsgJ' }, s), 'https://s.shopee.com.br/7AflwkNsgJ');
  assert.equal(social.postLink({ id: 3, store_id: 'mercadolivre', affiliate_url: 'https://www.mercadolivre.com.br/up/MLBU1?matt_word=a&matt_tool=1#origin=share&sid=share' }, s),
    'https://www.mercadolivre.com.br/up/MLBU1?matt_word=a&matt_tool=1');
  assert.equal(social.postLink({ id: 4, store_id: 'manual', loja_id: 7, original_url: 'https://loja.test/p' }, s), 'https://tanoofertou.com.br/o/4');
  assert.equal(social.postLink({ id: 5, store_id: 'manual', fonte: 'empresa', original_url: 'https://loja.test/p' }, s), 'https://tanoofertou.com.br/o/5');
});

test('no grupo, o link da loja vai como está (sem trocar pelo link do site)', async () => {
  const o = { id: 9, produto: 'Fone', store_id: 'shopee', categoria: 'audio', preco_atual: 10, affiliate_url: 'https://s.shopee.com.br/7AflwkNsgJ' };
  o.__link = social.postLink(o, s);
  const r = await envio.preparar(o, { id: 'g1@g.us', nome: 'Grupo' }, s, `Fone por R$ 10\n${o.__link}`);
  assert.equal(r.texto, 'Fone por R$ 10\nhttps://s.shopee.com.br/7AflwkNsgJ');
  assert.ok(!r.texto.includes('tanoofertou'));
});
