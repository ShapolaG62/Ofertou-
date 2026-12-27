// Pixel da Meta na página /grupo
const test = require('node:test');
const assert = require('node:assert/strict');
const { pagina, paginaDireta } = require('../src/paginas/grupo');
const grupos = [{ numero: 1, nome: 'x', tipos: [] }];

test('a página do site sai com o pixel dos anúncios no <head>, a visita e o clique no grupo', () => {
  const html = pagina({}, 0, { grupos });
  const head = html.slice(0, html.indexOf('</head>'));
  assert.ok(head.includes("fbq('init','1157256280424419')") && head.includes("fbq('track','PageView')"));
  assert.ok(html.includes("fbq('track', 'Lead')"));
  assert.ok(html.includes('facebook.com/tr?id=1157256280424419&amp;ev=PageView'));
});

test('o pixel do painel vale no lugar do padrão, e a página de um cliente não leva o pixel do site', () => {
  const doPainel = pagina({ grupo_pixel_meta: '999888777666' }, 0, { grupos });
  assert.ok(doPainel.includes("fbq('init','999888777666')") && !doPainel.includes('1157256280424419'));
  assert.ok(!pagina({}, 0, { site: false }).includes('fbq'));
  assert.ok(!pagina({ grupo_pixel_meta: "1');alert(1)//" }, 0, { grupos }).includes('alert(1)'));
});

test('o link direto do grupo (/grupo/1) registra a visita e a entrada no pixel e abre o grupo pedido', () => {
  const html = paginaDireta({}, 1);
  const head = html.slice(0, html.indexOf('</head>'));
  assert.equal(head.split("fbq('track','PageView')").length, 2);
  assert.equal(html.split("fbq('track', 'Lead')").length, 2);
  assert.ok(html.includes("location.replace('/grupo/entrar?g=1')") && html.includes('href="/grupo/entrar?g=1"'));
  assert.ok(!paginaDireta({ grupo_pixel_meta: 'x' }, 1).includes('fbq'));
});
