// Fotos enviadas por usuários, lojas e admin: nunca são gravadas como chegaram.
// Um "webshell" em upload é um arquivo que parece imagem (começa com os bytes de um JPG) mas carrega código
// (PHP, HTML, JavaScript) escondido no fim ou nos metadados. Para isso não ter onde se esconder:
//  1. o tipo é conferido pelo conteúdo (bytes iniciais), nunca pelo nome ou pelo que o navegador declarou;
//  2. a imagem é decodificada e REDESENHADA pelo sharp: o arquivo gravado é uma imagem nova, só com os pixels.
//     Qualquer coisa a mais (código anexado, EXIF, comentários, outro arquivo grudado) fica para trás;
//  3. SVG, HTML, GIF animado e qualquer outro formato são recusados; imagens gigantes (bomba de pixels) também;
//  4. o nome do arquivo é aleatório e a extensão vem do formato gravado, não do envio.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const FORMATOS = { jpeg: 'jpg', png: 'png', webp: 'webp' };
const MAX_PIXELS = 40e6; // ~6300 × 6300
const fail = (msg, status = 400) => Object.assign(new Error(msg), { status });

// Tipo real pelos bytes iniciais
function tipoPeloConteudo(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}

// Decodifica e redesenha. Devolve { buffer, ext }. opcoes: maxLado (px), qualidade
async function limpar(buf, { maxLado = 2400, qualidade = 86 } = {}) {
  const tipo = tipoPeloConteudo(buf);
  if (!tipo) throw fail('Envie fotos em JPG, PNG ou WEBP.');
  const sharp = require('sharp');
  let meta;
  try {
    meta = await sharp(buf, { limitInputPixels: MAX_PIXELS, failOn: 'error' }).metadata();
  } catch { throw fail('Não foi possível ler esta imagem. Envie outra foto.'); }
  if (meta.format !== tipo || !FORMATOS[meta.format]) throw fail('Envie fotos em JPG, PNG ou WEBP.');
  if (!meta.width || !meta.height || meta.width < 8 || meta.height < 8) throw fail('A imagem é pequena demais.');
  if ((meta.pages || 1) > 1) throw fail('Imagens animadas não são aceitas.');
  let img = sharp(buf, { limitInputPixels: MAX_PIXELS, failOn: 'error' })
    .rotate() // aplica a rotação do celular antes de jogar fora o EXIF
    .resize(maxLado, maxLado, { fit: 'inside', withoutEnlargement: true });
  if (tipo === 'jpeg') img = img.jpeg({ quality: qualidade, mozjpeg: true });
  else if (tipo === 'png') img = img.png({ compressionLevel: 9 });
  else img = img.webp({ quality: qualidade });
  let saida;
  try { saida = await img.toBuffer(); } catch { throw fail('Não foi possível ler esta imagem. Envie outra foto.'); }
  // Conferência final: o que vai para o disco é mesmo uma imagem do tipo esperado
  if (tipoPeloConteudo(saida) !== tipo) throw fail('Não foi possível ler esta imagem. Envie outra foto.');
  return { buffer: saida, ext: FORMATOS[tipo] };
}

// Grava numa pasta com nome aleatório. Devolve o nome do arquivo.
async function gravar(buf, pasta, opcoes) {
  const { buffer, ext } = await limpar(buf, opcoes);
  const nome = `${crypto.randomBytes(16).toString('hex')}.${ext}`;
  await fs.promises.writeFile(path.join(pasta, nome), buffer, { flag: 'wx' });
  return nome;
}

// Arquivos que podem ser entregues de /uploads. Todo o resto responde 404, mesmo que exista na pasta.
const UPLOAD_PERMITIDO = /^\/(?:[a-f0-9]{32}\.(jpg|png|webp|mp4|webm)|perfis\/[a-z0-9]{1,40}-(?:avatar|capa)-[a-f0-9]{10}\.(webp))$/;
const TIPO_DA_EXT = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', mp4: 'video/mp4', webm: 'video/webm' };

function guardaUploads(req, res, next) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(405).end();
  const m = UPLOAD_PERMITIDO.exec(req.path);
  if (!m) return res.status(404).type('text/plain').send('Não encontrado');
  res.setHeader('Content-Type', TIPO_DA_EXT[m[1] || m[2]]);
  next();
}

// Limpeza única das fotos que já estavam na pasta antes desta proteção: redesenha cada imagem e tira da pasta
// pública qualquer arquivo que não seja foto ou vídeo esperado (vai para data/quarentena-uploads, não é apagado).
async function limparExistentes(UPLOADS_DIR) {
  const quarentena = path.join(path.dirname(UPLOADS_DIR), 'quarentena-uploads');
  const r = { redesenhadas: 0, quarentena: 0 };
  const mover = async (arq, nome) => {
    await fs.promises.mkdir(quarentena, { recursive: true });
    await fs.promises.rename(arq, path.join(quarentena, `${Date.now()}-${nome.replace(/[^\w.-]/g, '_')}`));
    r.quarentena++;
  };
  const varrer = async (pasta, prefixo) => {
    let itens;
    try { itens = await fs.promises.readdir(pasta, { withFileTypes: true }); } catch { return; }
    for (const it of itens) {
      const arq = path.join(pasta, it.name);
      const rel = `${prefixo}/${it.name}`;
      if (it.isDirectory()) { if (rel === '/perfis') await varrer(arq, rel); else await mover(arq, it.name).catch(() => {}); continue; }
      const m = UPLOAD_PERMITIDO.exec(rel);
      if (!m) { await mover(arq, it.name).catch(() => {}); continue; }
      const ext = m[1] || m[2];
      if (ext === 'mp4' || ext === 'webm') continue;
      try {
        const original = await fs.promises.readFile(arq);
        const { buffer, ext: novo } = await limpar(original, { maxLado: 4000, qualidade: 90 });
        if (novo !== ext) throw new Error('tipo diferente da extensão');
        if (!buffer.equals(original)) { await fs.promises.writeFile(arq, buffer); r.redesenhadas++; }
      } catch { await mover(arq, it.name).catch(() => {}); }
    }
  };
  await varrer(UPLOADS_DIR, '');
  return r;
}

module.exports = { tipoPeloConteudo, limpar, gravar, guardaUploads, limparExistentes, UPLOAD_PERMITIDO, MAX_PIXELS };
