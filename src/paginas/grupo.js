// Página de captação do grupo (/grupo): para divulgar em bio, stories e anúncios pagos.
// Com a distribuição automática (src/grupos-divulgacao.js), mostra a lista dos grupos abertos, cada um com a foto, o nome
// exato e o que ele envia; a pessoa toca no que quer (/grupo/entrar?g=<número>). Sem ela, um botão "Entrar no grupo"
// leva ao próximo grupo da lista da Página do grupo (src/grupos-convite.js).
// site: false na página do cliente da ferramenta (/g/<endereço>), sem a marca do Ofertou! no topo.
// Segue o tema do site (claro, escuro ou o do aparelho: public/js/tema.js). Abre na mesma aba (sem botão Voltar: vale o do navegador).
// Com o Pixel da Meta configurado no painel, registra a visita (PageView) e o clique no grupo (Lead).
const ICONE_WA = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm5.4 13.9c-.2.6-1.3 1.2-1.8 1.3-.5.1-1 .1-1.6-.1-.4-.1-.9-.3-1.5-.6-2.6-1.1-4.3-3.8-4.5-4-.1-.2-1.1-1.4-1.1-2.7s.7-1.9.9-2.2c.2-.3.5-.3.7-.3h.5c.2 0 .4 0 .6.5l.8 2c.1.2.1.4 0 .5l-.3.5-.4.4c-.1.1-.3.3-.1.6.2.3.7 1.2 1.6 1.9 1.1 1 2 1.3 2.3 1.4.3.2.5.1.6 0l.9-1c.2-.3.4-.2.6-.1l1.9.9c.3.1.5.2.5.3.1.2.1.6-.1 1.2z"/></svg>';
const h = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Pixel da Meta de quem cuida dos anúncios do Ofertou!: vale quando o campo do painel está vazio. Só na página do site (as
// páginas /g/ dos clientes usam o pixel de cada um).
const PIXEL_DO_SITE = '1157256280424419';

// O código do pixel para o <head> e a versão sem JavaScript (vazios quando não há pixel válido)
function codigoPixel(s, site = true) {
  const informado = String(s.grupo_pixel_meta || '').trim() || (site ? PIXEL_DO_SITE : '');
  const pixel = /^\d{6,20}$/.test(informado) ? informado : '';
  const pixelJs = pixel ? `<!-- Meta Pixel Code -->
<script>!function(f,b,e,v,n,t,s){if(f.fbq)return;n=f.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';n.queue=[];t=b.createElement(e);t.async=!0;t.src=v;s=b.getElementsByTagName(e)[0];s.parentNode.insertBefore(t,s)}(window,document,'script','https://connect.facebook.net/en_US/fbevents.js');fbq('init','${pixel}');fbq('track','PageView');</script>
<!-- End Meta Pixel Code -->` : '';
  const pixelSemJs = pixel ? `<noscript><img height="1" width="1" style="display:none" alt="" src="https://www.facebook.com/tr?id=${pixel}&amp;ev=PageView&amp;noscript=1"></noscript>` : '';
  return { pixel, pixelJs, pixelSemJs };
}

function pagina(s, total, { entrar = '/grupo/entrar', tituloPadrao = 'Entre no grupo de ofertas do Ofertou!', grupos = null, site = true } = {}) {
  const lista = grupos && grupos.length ? grupos : null;
  const titulo = s.grupo_titulo || tituloPadrao;
  const texto = s.grupo_texto || 'Promoções de verdade das maiores lojas do Brasil, conferidas várias vezes por dia. É grátis e você sai quando quiser.';
  const { pixel, pixelJs, pixelSemJs } = codigoPixel(s, site);
  const cartao = g => `<a class="grupo entrar" href="${h(entrar)}?g=${Number(g.numero)}" target="_top" rel="nofollow noopener">
      <span class="foto"><img src="${h(g.foto || '/images/capi-grupo.jpg')}" alt="" width="64" height="64" loading="lazy" decoding="async"><span class="selo">${ICONE_WA}</span></span>
      <span class="info">
        <b class="nome">${h(g.nome || `Grupo ${g.numero}`)}</b>
        <span class="envia">Envia ofertas de:</span>
        <span class="tipos">${g.tipos && g.tipos.length ? g.tipos.map(t => `<span>${h(t.icone)} ${h(t.nome)}</span>`).join('') : '<span>🛍️ Tudo um pouco</span>'}</span>
        <span class="acao">Entrar no grupo <span aria-hidden="true">→</span></span>
      </span>
    </a>`;
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8">
${pixelJs}
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${h(titulo)}</title>
<meta name="description" content="${h(texto)}">
<meta property="og:title" content="${h(titulo)}"><meta property="og:description" content="${h(texto)}">
<meta property="og:image" content="/images/icon-512.png"><meta name="theme-color" content="#ffffff">
<link rel="icon" href="/images/favicon-32x32.png">
<script src="/js/tema.js?v=20261335"></script>
<link href="https://fonts.googleapis.com/css2?family=Figtree:wght@500;700;800;900&display=swap" rel="stylesheet">
<style>
  :root { --fundo: #f5f8f6; --fundo2: #e9f6ee; --cartao: #ffffff; --borda: #dfe8e3; --texto: #10201a; --suave: #5b6d64; --chip: #eef4f0;
    --verde: #1fa855; --verde-forte: #148a43; --verde-claro: rgba(31,168,85,.12); --sombra: 0 6px 22px rgba(16,32,26,.08); color-scheme: light; }
  [data-theme="dark"] { --fundo: #0b0f0d; --fundo2: #102219; --cartao: #151b18; --borda: #26302b; --texto: #eef3f0; --suave: #a3b4ab; --chip: #1f2823;
    --verde: #25d366; --verde-forte: #2bd47d; --verde-claro: rgba(37,211,102,.14); --sombra: 0 8px 26px rgba(0,0,0,.35); color-scheme: dark; }
  @media (prefers-color-scheme: dark) { :root:not([data-theme]) { --fundo: #0b0f0d; --fundo2: #102219; --cartao: #151b18; --borda: #26302b; --texto: #eef3f0;
    --suave: #a3b4ab; --chip: #1f2823; --verde: #25d366; --verde-forte: #2bd47d; --verde-claro: rgba(37,211,102,.14); --sombra: 0 8px 26px rgba(0,0,0,.35); color-scheme: dark; } }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100dvh; font-family: Figtree, system-ui, sans-serif; color: var(--texto);
    background: radial-gradient(800px 420px at 85% -10%, var(--fundo2), transparent 65%), var(--fundo); }
  .topo { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; justify-content: center; gap: 10px; min-height: 52px; padding: 10px 16px; padding-top: max(10px, env(safe-area-inset-top));
    background: color-mix(in srgb, var(--fundo) 88%, transparent); backdrop-filter: blur(10px); border-bottom: 1px solid var(--borda); }
  .marca { font-weight: 900; font-size: 17px; color: var(--texto); text-decoration: none; }
  .marca em { font-style: normal; color: var(--verde); }
  main { width: min(560px, 100%); margin: 0 auto; padding: 22px 16px 40px; display: grid; gap: 18px; }
  .chamada { display: grid; justify-items: center; text-align: center; gap: 10px; }
  .capi { width: 104px; height: 104px; filter: drop-shadow(0 10px 24px rgba(0,0,0,.22)); animation: pulo 2.4s ease-in-out infinite; }
  @keyframes pulo { 50% { transform: translateY(-5px) rotate(-2deg); } }
  @media (prefers-reduced-motion: reduce) { .capi { animation: none; } }
  h1 { margin: 0; font-size: clamp(26px, 7vw, 34px); line-height: 1.12; letter-spacing: -.02em; font-weight: 900; }
  h1 em { font-style: normal; color: var(--verde); }
  .chamada p { margin: 0; color: var(--suave); font-size: 16px; line-height: 1.5; max-width: 440px; }
  .prova { display: inline-flex; align-items: center; gap: 6px; padding: 6px 12px; border-radius: 999px; background: var(--verde-claro); color: var(--verde-forte); font-weight: 800; font-size: 14px; }
  h2 { margin: 6px 0 0; font-size: 19px; font-weight: 900; }
  .dica { margin: -10px 0 0; color: var(--suave); font-size: 14.5px; }
  .grupos { display: grid; gap: 12px; }
  .grupo { display: flex; gap: 14px; align-items: flex-start; padding: 14px; border-radius: 18px; text-decoration: none; color: var(--texto);
    background: var(--cartao); border: 1px solid var(--borda); box-shadow: var(--sombra); transition: transform .15s, border-color .15s; }
  .grupo:hover, .grupo:focus-visible { border-color: var(--verde); transform: translateY(-2px); outline: none; }
  .grupo:active { transform: scale(.99); }
  .foto { position: relative; flex: none; width: 64px; height: 64px; }
  .foto img { width: 64px; height: 64px; border-radius: 50%; object-fit: cover; background: var(--chip); border: 2px solid var(--verde); }
  .selo { position: absolute; right: -2px; bottom: -2px; width: 24px; height: 24px; border-radius: 50%; display: grid; place-items: center;
    background: #25d366; color: #fff; border: 2px solid var(--cartao); }
  .selo svg { width: 14px; height: 14px; }
  .info { flex: 1; min-width: 0; display: grid; gap: 6px; }
  .nome { font-size: 17px; font-weight: 900; line-height: 1.25; overflow-wrap: anywhere; }
  .envia { color: var(--suave); font-size: 13px; font-weight: 700; }
  .tipos { display: flex; flex-wrap: wrap; gap: 6px; }
  .tipos span { font-size: 13px; font-weight: 700; padding: 4px 9px; border-radius: 999px; background: var(--chip); color: var(--texto); }
  .acao { justify-self: start; margin-top: 4px; display: inline-flex; align-items: center; gap: 6px; padding: 9px 16px; border-radius: 999px;
    background: var(--verde); color: #fff; font-weight: 900; font-size: 15px; }
  [data-theme="dark"] .acao { color: #062b17; }
  @media (prefers-color-scheme: dark) { :root:not([data-theme]) .acao { color: #062b17; } }
  .btn { width: 100%; display: flex; align-items: center; justify-content: center; gap: 10px; padding: 18px; border-radius: 999px; border: 0;
    background: #25d366; color: #062b17; font: 900 19px Figtree, system-ui, sans-serif; text-decoration: none; box-shadow: 0 10px 30px rgba(37,211,102,.35); }
  .btn svg { width: 24px; height: 24px; }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
  li { display: flex; gap: 10px; align-items: center; padding: 12px 14px; border-radius: 14px; background: var(--cartao); border: 1px solid var(--borda); font-weight: 700; font-size: 15px; }
  small { display: block; text-align: center; color: var(--suave); font-size: 12.5px; line-height: 1.5; }
</style></head><body>${pixelSemJs}
<header class="topo">
  ${site ? '<a class="marca" href="/">Ofertou<em>!</em></a>' : ''}
</header>
<main>
  <section class="chamada">
    <img class="capi" src="/images/pet-capi.png" alt="Capi, a mascote do Ofertou!" width="104" height="104">
    <h1>${h(titulo).replace(/Ofertou!/, '<em>Ofertou!</em>')}</h1>
    <p>${h(texto)}</p>
    ${total >= 50 ? `<span class="prova">✅ ${total.toLocaleString('pt-BR')} pessoas já entraram pelo nosso link</span>` : ''}
  </section>
  ${lista ? `<h2>Escolha o seu grupo</h2>
  <p class="dica">Toque no grupo com as ofertas que você quer receber.</p>
  <div class="grupos">${lista.map(cartao).join('')}</div>` : `<ul>
    <li><span>🔥</span> Só desconto que a própria loja mostra</li>
    <li><span>✅</span> Preço conferido várias vezes por dia</li>
    <li><span>🛒</span> Mercado Livre, Amazon, Shopee, Magalu e mais</li>
  </ul>
  <a class="btn entrar" href="${h(entrar)}" id="entrar" target="_top" rel="nofollow noopener">${ICONE_WA}Entrar no grupo</a>`}
  <small>Você vai para o WhatsApp. Sem spam: só ofertas, e você sai quando quiser.</small>
</main>
<script>
  // Aberta dentro de um quadro (a central de quem está logado): sai dele, porque o convite do WhatsApp não abre em quadro
  try { if (window.top !== window) window.top.location.href = location.href; } catch (x) {}
${pixel ? "  document.querySelectorAll('.entrar').forEach(function (a) { a.addEventListener('click', function () { try { fbq('track', 'Lead'); } catch (e) {} }); });\n" : ''}</script>
</body></html>`;
}

// Link direto de um grupo para os anúncios (/grupo/<número>): registra a visita (PageView) e a entrada (Lead) no pixel e
// abre o WhatsApp sozinho. Se o pixel for bloqueado ou demorar, abre do mesmo jeito em até 3 segundos; o botão é a reserva.
function paginaDireta(s, numero) {
  const { pixel, pixelJs, pixelSemJs } = codigoPixel(s);
  const destino = `/grupo/entrar?g=${Number(numero)}`;
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8">
${pixelJs}
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Entre no grupo de ofertas do Ofertou!</title>
<meta name="description" content="Promoções de verdade das maiores lojas do Brasil, direto no seu WhatsApp. É grátis e você sai quando quiser.">
<meta name="robots" content="noindex">
<meta property="og:title" content="Entre no grupo de ofertas do Ofertou!"><meta property="og:image" content="/images/icon-512.png">
<link rel="icon" href="/images/favicon-32x32.png">
<noscript><meta http-equiv="refresh" content="1;url=${destino}"></noscript>
<script src="/js/tema.js?v=20261335"></script>
<style>
  :root { --fundo: #f5f8f6; --texto: #10201a; --suave: #5b6d64; color-scheme: light; }
  [data-theme="dark"] { --fundo: #0b0f0d; --texto: #eef3f0; --suave: #a3b4ab; color-scheme: dark; }
  @media (prefers-color-scheme: dark) { :root:not([data-theme]) { --fundo: #0b0f0d; --texto: #eef3f0; --suave: #a3b4ab; color-scheme: dark; } }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: 24px; text-align: center; background: var(--fundo); color: var(--texto); font-family: Figtree, system-ui, sans-serif; }
  main { width: min(400px, 100%); display: grid; justify-items: center; gap: 14px; }
  h1 { margin: 0; font-size: 26px; line-height: 1.2; font-weight: 900; }
  p { margin: 0; color: var(--suave); font-size: 16px; line-height: 1.5; }
  .btn { width: 100%; margin-top: 8px; display: flex; align-items: center; justify-content: center; gap: 10px; padding: 17px; border-radius: 999px; background: #25d366; color: #062b17; font-weight: 900; font-size: 18px; text-decoration: none; }
  .btn svg { width: 24px; height: 24px; }
</style></head><body>${pixelSemJs}
<main>
  <img src="/images/pet-capi.png" alt="Capi, a mascote do Ofertou!" width="104" height="104">
  <h1>Abrindo o grupo no WhatsApp…</h1>
  <p>Se não abrir sozinho, toque no botão.</p>
  <a class="btn" id="entrar" href="${destino}" target="_top" rel="nofollow noopener">${ICONE_WA}Entrar no grupo</a>
</main>
<script>
(function () {
  var foi = false;
  function abrir() { if (foi) return; foi = true; (window.top || window).location.replace('${destino}'); }
${pixel ? `  try { fbq('track', 'Lead'); } catch (e) {}
  // Só sai da página depois que o registro da entrada chegou à Meta (ou em 3 segundos, se o pixel for bloqueado ou demorar)
  var inicio = Date.now();
  var espera = setInterval(function () {
    var enviado = false;
    try { enviado = performance.getEntriesByType('resource').some(function (r) { return /facebook\\.com\\/tr.*[?&]ev=Lead/.test(r.name); }); } catch (e) {}
    if (!enviado && Date.now() - inicio < 3000) return;
    clearInterval(espera); abrir();
  }, 50);` : '  abrir();'}
})();
</script>
</body></html>`;
}

module.exports = { pagina, paginaDireta };
