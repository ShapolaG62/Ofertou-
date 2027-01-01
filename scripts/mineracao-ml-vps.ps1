# Ofertou! - mantem ligado, na VPS Windows, o Chrome que minera o Mercado Livre pela extensao.
# O Mercado Livre nao libera os precos para o servidor; num Chrome de verdade, com a sua conta, a busca abre normalmente.
# O que faz: abre um Chrome separado (perfil proprio), abre de novo se ele fechar, e se coloca para abrir com o Windows.
# Uso: mineracao-ml-vps.bat            (so isso)
#      mineracao-ml-vps.bat -Tirar     (para de abrir sozinho com o Windows)
#      mineracao-ml-vps.bat -Configurar (abre de novo as paginas da primeira vez)
param([switch]$Tirar, [switch]$Configurar, [string]$Perfil = "$env:LOCALAPPDATA\OfertouChromeML", [int]$Voltas = 0, [switch]$SemInicio)
$ErrorActionPreference = 'Stop'
$raiz = Split-Path -Parent $PSScriptRoot
$extensao = Join-Path $raiz 'extensao-comissao'
$atalho = Join-Path ([Environment]::GetFolderPath('Startup')) 'Ofertou Mercado Livre.lnk'

if ($Tirar) {
  if (Test-Path $atalho) { Remove-Item $atalho -Confirm:$false }
  Write-Host 'Pronto: nao abre mais sozinho com o Windows.'
  exit 0
}

$chrome = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $chrome) {
  Write-Host 'O Google Chrome nao esta instalado nesta VPS. Instale em https://www.google.com/chrome e abra este arquivo de novo.' -ForegroundColor Yellow
  exit 1
}

function Get-ChromeML {
  Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe'" | Where-Object {
    $_.CommandLine -and $_.CommandLine.Contains($Perfil) -and $_.CommandLine -notmatch '--type=' }
}

# Abre sozinho quando alguem entra no Windows
if (-not $SemInicio) {
  $w = New-Object -ComObject WScript.Shell
  $l = $w.CreateShortcut($atalho)
  $l.TargetPath = Join-Path $raiz 'mineracao-ml-vps.bat'
  $l.WorkingDirectory = $raiz
  $l.WindowStyle = 7
  $l.Save()
}

$opcoes = @("--user-data-dir=`"$Perfil`"", '--no-first-run', '--no-default-browser-check', '--hide-crash-restore-bubble')
$primeira = $Configurar -or -not (Test-Path $Perfil)
if ($primeira) {
  Write-Host ''
  Write-Host ' PRIMEIRA VEZ: faca estes 3 passos no Chrome que vai abrir' -ForegroundColor Cyan
  Write-Host ' 1) Abra uma aba nova, digite  chrome://extensions  e aperte Enter. Ligue o "Modo do desenvolvedor" (em cima, a direita),'
  Write-Host '    clique em "Carregar sem compactacao" e escolha esta pasta:'
  Write-Host "    $extensao" -ForegroundColor Green
  Write-Host ' 2) Na aba do Mercado Livre: entre na sua conta.'
  Write-Host ' 3) Na aba do Ofertou!: entre como administrador e abra o Painel uma vez.'
  Write-Host ''
  try { Set-Clipboard -Value $extensao; Write-Host ' (O endereco da pasta ja esta copiado: e so colar.)' } catch {}
  Write-Host ''
}
Write-Host 'Deixe esta janela aberta (pode minimizar). Para sair da VPS, feche a janela da area de trabalho remota no X. NAO use "Sair" nem "Encerrar sessao": isso fecha o Chrome.'

$n = 0
while ($true) {
  if (-not (Get-ChromeML)) {
    $paginas = if ($primeira) { @('https://www.mercadolivre.com.br/', 'https://tanoofertou.com.br/central') } else { @('https://www.mercadolivre.com.br/') }
    Start-Process -FilePath $chrome -ArgumentList ($opcoes + $paginas)
    Write-Host ("{0:dd/MM HH:mm} Chrome aberto." -f (Get-Date))
    $primeira = $false
  }
  $n++
  if ($Voltas -gt 0 -and $n -ge $Voltas) { break }
  Start-Sleep -Seconds 30
}
