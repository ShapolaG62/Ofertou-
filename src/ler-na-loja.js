// Lê um produto direto na loja, pelo jeito que cada uma permite: API oficial (Mercado Livre e Shopee, com as chaves
// do site), catálogo da loja (KaBuM!) ou a página do produto (Amazon e Magalu/Magazine Você).
// Resposta: { deal } (com preço e preço riscado) | { disponivel: false } (sumiu ou está sem desconto) | null (não deu para ler).
const settings = require('./settings');

const LOJAS_COM_LEITURA = ['mercadolivre', 'shopee', 'kabum', 'amazon', 'magalu'];

// Dados do produto pela API oficial da loja (com as chaves do site). null = não deu para consultar.
async function lerNaLoja(store, url, pid) {
  const s = settings.getAll();
  const { getStore } = require('./stores');
  if (store.id === 'shopee') {
    if (!s.shopee_app_id || !s.shopee_app_secret) return null;
    const r = await getStore('shopee').porLink(url, s);
    if (r.status !== 'ok') return null;
    if (!r.deals.length) return { disponivel: false };
    return { deal: r.deals[0] };
  }
  if (store.id === 'mercadolivre' && pid) {
    const ml = getStore('mercadolivre');
    if (/\/p\/MLB\d+/i.test(url)) {
      const catalogo = (/\/p\/(MLB\d+)/i.exec(url) || [])[1];
      const deal = await ml.ofertaDoProduto(catalogo, s);
      if (deal === null && s.ml_client_id) return { disponivel: false };
      return deal ? { deal } : null;
    }
    const d = await ml.dadosDoAnuncio(pid, s);
    if (!d) return null;
    if (d.disponivel === false) return { disponivel: false };
    return { deal: d };
  }
  // Amazon (página do produto), KaBuM! (catálogo da loja) e Magalu (página do produto na sua loja Magazine Você)
  if (['amazon', 'kabum', 'magalu'].includes(store.id) && pid) return getStore(store.id).lerProduto(pid, s);
  return null;
}

module.exports = { lerNaLoja, LOJAS_COM_LEITURA };
