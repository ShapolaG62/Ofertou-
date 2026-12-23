// Pixel da Meta na página /grupo
const test = require('node:test');
const assert = require('node:assert/strict');
const { pagina } = require('../src/paginas/grupo');
const grupos = [{ numero: 1, nome: 'x', tipos: [] }];
// O código como o gestor de tráfego mandou
const CODIGO = [
  "<!-- Meta Pixel Code -->",
  "<script>",
  "!function(f,b,e,v,n,t,s)",
  "{if(f.fbq)return;n=f.fbq=function(){n.callMethod?",
  "n.callMethod.apply(n,arguments):n.queue.push(arguments)};",
  "if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';",
  "n.queue=[];t=b.createElement(e);t.async=!0;",
  "t.src=v;s=b.getElementsByTagName(e)[0];",
  "s.parentNode.insertBefore(t,s)}(window, document,'script',",
  "'https://connect.facebook.net/en_US/fbevents.js');",
  "fbq('init', '1157256280424419');",
  "fbq('track', 'PageView');",
  "</script>",
  "<noscript><img height=\"1\" width=\"1\" style=\"display:none\"",
  "src=\"https://www.facebook.com/tr?id=1157256280424419&ev=PageView&noscript=1\"",
  "/></noscript>",
  "<!-- End Meta Pixel Code -->"
].join('\n');

test('o código do pixel sai igual ao enviado, dentro do <head> e uma vez só', () => {
  const html = pagina({}, 0, { grupos });
  assert.ok(html.slice(html.indexOf('<head>'), html.indexOf('</head>')).includes(CODIGO));
  assert.equal(html.split("fbq('track', 'PageView')").length, 2, 'uma visita por abertura');
  assert.ok(html.includes("fbq('track', 'Lead')"), 'clique no grupo');
});

test('o pixel do painel vale no lugar do padrão, e a página de um cliente não leva o pixel do site', () => {
  const doPainel = pagina({ grupo_pixel_meta: '999888777666' }, 0, { grupos });
  assert.ok(doPainel.includes("fbq('init', '999888777666')") && !doPainel.includes('1157256280424419'));
  assert.ok(!pagina({}, 0, { site: false }).includes('fbq'));
  assert.ok(!pagina({ grupo_pixel_meta: "1');alert(1)//" }, 0, { grupos }).includes('alert(1)'));
});
