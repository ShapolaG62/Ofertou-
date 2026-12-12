/* Ofertou! — Área quente: mapa de calor do site (Painel → Área quente).
   Só funciona para quem aceitou os cookies de estatística. Não guarda quem é a pessoa nem o que ela digita: só por onde
   o mouse passou e onde clicou (posição na página, em quadradinhos) e o nome da área clicada (botão, cartão, menu).
   Junta na memória e envia em lotes pequenos a cada 20 segundos e ao sair da página. */
(function () {
  'use strict';
  if (window.top !== window && /[?&]aq=painel\b/.test(location.search)) return; // a prévia dentro do painel não conta
  if (window.__ofertouAQ) return;
  window.__ofertouAQ = true;

  const COLUNAS = 50, LINHA_PX = 20, MAX_LINHAS = 1500;
  const celular = matchMedia('(pointer: coarse)').matches || innerWidth < 768;
  let ligado = false, novaVisita = true;
  let mov = new Map(), cli = [], areas = {};
  let ultimoMov = 0;

  const NOMES = { 'store-tabs': 'Abas das lojas', vitrine: 'Vitrine', 'vitrine-palco': 'Vitrine', filters: 'Filtros', featured: 'Destaques', 'sub-chips': 'Subcategorias',
    'search-form': 'Busca', ofertas: 'Lista de ofertas', 'wa-header': 'Botão do WhatsApp', 'wa-faixa': 'Faixa do WhatsApp', 'comu-card': 'Comunidade', 'hero-stats': 'Números do topo',
    pagination: 'Páginas da lista', sort: 'Ordenar', 'account-link': 'Minha conta', 'conta-btn': 'Minha conta', 'expired-notice': 'Aviso de oferta expirada' };
  const aceitou = () => window.OfertouCookies && window.OfertouCookies.aceitou() === true;

  function posicao(e) {
    const doc = document.documentElement;
    const largura = doc.clientWidth || innerWidth;
    const x = Math.min(COLUNAS - 1, Math.max(0, Math.floor((e.clientX / largura) * COLUNAS)));
    const y = Math.min(MAX_LINHAS - 1, Math.max(0, Math.floor((e.clientY + scrollY) / LINHA_PX)));
    return [x, y];
  }

  // Nome amigável da área clicada: marcação data-aq, cartão de oferta, botão/link (texto curto) ou a seção
  function nomeDaArea(el) {
    if (!el || !el.closest) return null;
    const marcado = el.closest('[data-aq]');
    if (marcado) return marcado.getAttribute('data-aq');
    if (el.closest('.card, .offer-card, [data-oferta]')) return 'Cartão de oferta';
    if (el.closest('input[type="search"], .search, #busca, #q')) return 'Busca';
    const alvo = el.closest('a, button, [role="button"], select, label, summary');
    if (alvo) {
      const texto = (alvo.getAttribute('aria-label') || alvo.getAttribute('title') || alvo.innerText || alvo.textContent || '').replace(/\s+/g, ' ').trim();
      if (texto) return `${alvo.tagName === 'A' ? 'Link' : 'Botão'}: ${texto.slice(0, 40)}`;
    }
    const secao = el.closest('[id], header, nav, footer, aside, main, section');
    if (secao) return (secao.id && NOMES[secao.id]) || (secao.id ? `#${secao.id}` : ({ header: 'Topo', nav: 'Menu', footer: 'Rodapé', aside: 'Lateral' })[secao.tagName.toLowerCase()] || secao.tagName.toLowerCase());
    return null;
  }

  function aoMover(e) {
    const agora = Date.now();
    if (agora - ultimoMov < 120) return;
    ultimoMov = agora;
    const [x, y] = posicao(e);
    const k = `${x},${y}`;
    mov.set(k, (mov.get(k) || 0) + 1);
    if (mov.size >= 380) enviar();
  }

  function aoClicar(e) {
    if (cli.length < 100) cli.push(posicao(e));
    const nome = nomeDaArea(e.target);
    if (nome) areas[nome] = (areas[nome] || 0) + 1;
  }

  function enviar() {
    if (!ligado || !aceitou()) return;
    if (!mov.size && !cli.length && !Object.keys(areas).length && !novaVisita) return;
    const corpo = JSON.stringify({
      p: location.pathname, d: celular ? 'celular' : 'computador', nova: novaVisita,
      mov: [...mov].slice(0, 400).map(([k, n]) => { const [x, y] = k.split(','); return [Number(x), Number(y), Math.min(n, 50)]; }),
      cli, areas,
    });
    novaVisita = false; mov = new Map(); cli = []; areas = {};
    try {
      if (navigator.sendBeacon && navigator.sendBeacon('/api/aq', new Blob([corpo], { type: 'application/json' }))) return;
    } catch { /* tenta pelo fetch */ }
    fetch('/api/aq', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: corpo, keepalive: true, credentials: 'same-origin' }).catch(() => {});
  }

  function ligar() {
    if (ligado || !aceitou()) return;
    ligado = true;
    if (!celular) addEventListener('mousemove', aoMover, { passive: true });
    addEventListener('click', aoClicar, { passive: true, capture: true });
    setInterval(enviar, 20000);
    addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') enviar(); });
    addEventListener('pagehide', enviar);
    setTimeout(enviar, 3000); // conta a visita
  }

  addEventListener('ofertou:cookies', e => { if (e.detail && e.detail.aceitou) ligar(); });
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ligar); else ligar();
  setTimeout(ligar, 1500); // o aviso de cookies pode carregar depois deste arquivo
})();
