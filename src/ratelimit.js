// Limitador simples em memória: no máximo `max` tentativas por chave dentro da janela.
function createLimiter(max, windowMinutes) {
  const hits = new Map(); // chave -> [timestamps]
  return {
    // Retorna os minutos que faltam para liberar (0 = liberado) e registra a tentativa.
    hit(key) {
      const now = Date.now();
      const windowMs = windowMinutes * 60000;
      const list = (hits.get(key) || []).filter(t => now - t < windowMs);
      if (list.length >= max) {
        hits.set(key, list);
        return Math.ceil((windowMs - (now - list[0])) / 60000);
      }
      list.push(now);
      hits.set(key, list);
      return 0;
    },
    reset(key) { hits.delete(key); },
  };
}

// Tentativas de senha por CONTA (o limite por IP não basta: um ataque pode vir de muitos IPs, e um login certo
// na conta do próprio atacante não pode zerar as tentativas contra a conta dos outros)
const porConta = createLimiter(10, 15);  // 10 senhas erradas por conta a cada 15 min
const senhaAtual = createLimiter(8, 15); // confirmação da senha atual (trocar senha, excluir conta...)
const chaveConta = v => String(v || '').trim().toLowerCase().slice(0, 200);

module.exports = { createLimiter, porConta, senhaAtual, chaveConta };
