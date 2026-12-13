// Envio de fotos: arquivos com código escondido (webshell) não chegam ao disco nem são entregues pelo site.
const os = require('os');
const fs = require('fs');
const path = require('path');
const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const seg = require('../src/imagem-segura');

const PHP = Buffer.from('<?php system($_GET["c"]); ?><script>alert(1)</script>');
const jpg = () => sharp({ create: { width: 40, height: 30, channels: 3, background: '#3a7' } }).jpeg().toBuffer();
const png = () => sharp({ create: { width: 40, height: 30, channels: 4, background: '#3a7' } }).png().toBuffer();
const temCodigo = b => /<\?php|<script/i.test(b.toString('latin1'));

test('foto com código grudado no fim sai redesenhada, sem o código', async () => {
  for (const [base, ext] of [[await jpg(), 'jpg'], [await png(), 'png']]) {
    const veneno = Buffer.concat([base, PHP]);
    assert.ok(temCodigo(veneno));
    const r = await seg.limpar(veneno);
    assert.equal(r.ext, ext);
    assert.ok(!temCodigo(r.buffer), `${ext}: o código não pode sobrar no arquivo gravado`);
    const meta = await sharp(r.buffer).metadata();
    assert.equal(meta.width, 40);
  }
});

test('código nos metadados (comentário/EXIF) também some', async () => {
  const comExif = await sharp(await jpg()).withMetadata({ exif: { IFD0: { ImageDescription: '<?php eval($_POST[x]); ?>' } } }).jpeg().toBuffer();
  assert.ok(temCodigo(comExif));
  assert.ok(!temCodigo((await seg.limpar(comExif)).buffer));
});

test('recusa o que não é JPG, PNG ou WEBP de verdade', async () => {
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script></svg>');
  const htmlComCabecaDeJpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('<html><body><?php echo 1; ?></body></html>')]);
  const gif = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#000' } }).gif().toBuffer();
  const pngComNomeDeJpg = await png(); // o tipo vem do conteúdo, não importa o nome
  for (const [nome, b] of [['svg', svg], ['html com cabeça de jpg', htmlComCabecaDeJpg], ['gif', gif], ['vazio', Buffer.alloc(0)], ['texto', PHP]]) {
    await assert.rejects(seg.limpar(b), /JPG, PNG ou WEBP|ler esta imagem/, nome);
  }
  assert.equal((await seg.limpar(pngComNomeDeJpg)).ext, 'png');
});

test('bomba de pixels é recusada', async () => {
  const enorme = await sharp({ create: { width: 7000, height: 7000, channels: 3, background: '#fff' } }).png({ compressionLevel: 9, palette: true }).toBuffer();
  await assert.rejects(seg.limpar(enorme), /ler esta imagem/);
});

test('/uploads só entrega nomes no formato do site', () => {
  const h = '0123456789abcdef0123456789abcdef';
  for (const ok of [`/${h}.jpg`, `/${h}.webp`, `/${h}.mp4`, '/perfis/u15-avatar-8bf6faf620.webp']) assert.ok(seg.UPLOAD_PERMITIDO.test(ok), ok);
  for (const ruim of ['/shell.php', `/${h}.php`, `/${h}.jpg.php`, `/${h}.svg`, `/${h}.html`, '/perfis/../shell.php', `/${h}.JPG`, '/perfis/x-avatar-1.php', '/.htaccess', `/sub/${h}.jpg`]) {
    assert.ok(!seg.UPLOAD_PERMITIDO.test(ruim), ruim);
  }
});

test('limpeza dos arquivos que já estavam na pasta', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ofertou-up-'));
  const up = path.join(dir, 'uploads');
  fs.mkdirSync(path.join(up, 'perfis'), { recursive: true });
  const h1 = 'a'.repeat(32), h2 = 'b'.repeat(32), h3 = 'c'.repeat(32);
  fs.writeFileSync(path.join(up, `${h1}.jpg`), await jpg());
  fs.writeFileSync(path.join(up, `${h2}.jpg`), Buffer.concat([await jpg(), PHP]));
  fs.writeFileSync(path.join(up, `${h3}.png`), Buffer.from('<?php echo "não sou imagem"; ?>'));
  fs.writeFileSync(path.join(up, 'shell.php'), PHP);
  fs.mkdirSync(path.join(up, 'escondido'));
  const r = await seg.limparExistentes(up);
  assert.ok(fs.existsSync(path.join(up, `${h1}.jpg`)));
  assert.ok(!temCodigo(fs.readFileSync(path.join(up, `${h2}.jpg`))), 'a foto com código foi redesenhada');
  assert.ok(!fs.existsSync(path.join(up, `${h3}.png`)), 'texto com nome de foto sai da pasta pública');
  assert.ok(!fs.existsSync(path.join(up, 'shell.php')));
  assert.ok(!fs.existsSync(path.join(up, 'escondido')));
  assert.equal(r.quarentena, 3);
  assert.equal(fs.readdirSync(path.join(dir, 'quarentena-uploads')).length, 3, 'isolados, não apagados');
  fs.rmSync(dir, { recursive: true, force: true });
});
