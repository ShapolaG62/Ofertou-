// Cofre: criptografia das chaves e senhas guardadas no banco (Mercado Pago, chaves de API das lojas, tokens das redes,
// senha do e-mail...). Quem conseguir uma cópia do banco (ofertas.db ou um backup) não lê esses valores sem a chave.
// Algoritmo AES-256-GCM (cifra e confere se o valor foi adulterado). Formato salvo: "cofre:v1:<base64 de iv|tag|dados>".
// A chave fica FORA do banco: variável OFERTOU_CHAVE_SEGREDOS (64 caracteres hexadecimais) no .env do site, criada
// sozinha na primeira vez. O .env não vai para o GitHub nem para os backups. Sem ela, os valores cifrados não abrem e
// precisam ser digitados de novo no painel — por isso guarde uma cópia do .env num lugar seguro.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PREFIXO = 'cofre:v1:';
const VAR = 'OFERTOU_CHAVE_SEGREDOS';
const ENV = path.join(__dirname, '..', '.env');
let chave = null;
let avisou = false;

function carregar() {
  if (chave) return chave;
  if (!process.env[VAR]) { try { process.loadEnvFile(ENV); } catch { /* sem .env ainda */ } }
  let hex = String(process.env[VAR] || '').trim();
  if (!/^[0-9a-f]{64}$/i.test(hex)) {
    hex = crypto.randomBytes(32).toString('hex');
    // Nos testes automáticos a chave é só da memória: nada é gravado no .env
    if (!process.env.NODE_TEST_CONTEXT && process.env.NODE_ENV !== 'test') {
      try {
        const atual = fs.existsSync(ENV) ? fs.readFileSync(ENV, 'utf8') : '';
        fs.writeFileSync(ENV, `${atual}${atual && !atual.endsWith('\n') ? '\n' : ''}# Chave do cofre (criptografia das chaves de API no banco). Não apague nem compartilhe.\n${VAR}=${hex}\n`, { mode: 0o600 });
        console.log('[COFRE] Chave de criptografia criada no arquivo .env. Guarde uma cópia desse arquivo num lugar seguro.');
      } catch (err) {
        console.error(`[COFRE] Não consegui gravar a chave no .env (${err.message}). Defina ${VAR} nas variáveis do servidor.`);
      }
    }
    process.env[VAR] = hex;
  }
  chave = Buffer.from(hex, 'hex');
  return chave;
}

const cifrado = v => typeof v === 'string' && v.startsWith(PREFIXO);

function cifrar(texto) {
  if (texto == null || texto === '' || cifrado(texto)) return texto;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', carregar(), iv);
  const dados = Buffer.concat([c.update(String(texto), 'utf8'), c.final()]);
  return PREFIXO + Buffer.concat([iv, c.getAuthTag(), dados]).toString('base64');
}

// Valor antigo (ainda sem cifra) volta como está; valor que não abre (chave trocada ou adulterado) volta vazio
function abrir(valor) {
  if (!cifrado(valor)) return valor;
  try {
    const buf = Buffer.from(valor.slice(PREFIXO.length), 'base64');
    const d = crypto.createDecipheriv('aes-256-gcm', carregar(), buf.subarray(0, 12));
    d.setAuthTag(buf.subarray(12, 28));
    return Buffer.concat([d.update(buf.subarray(28)), d.final()]).toString('utf8');
  } catch {
    if (!avisou) { avisou = true; console.error(`[COFRE] Uma chave salva não abriu: a ${VAR} do .env não é a mesma de quando ela foi salva. Digite a chave de novo no painel.`); }
    return '';
  }
}

// Só para os testes
const _paraTestes = hex => { chave = hex ? Buffer.from(hex, 'hex') : null; avisou = false; };

module.exports = { cifrar, abrir, cifrado, PREFIXO, _paraTestes };
