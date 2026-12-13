@echo off
cd /d "%~dp0"
if not exist node_modules (
  echo Instalando dependencias...
  call npm install
)
echo Abrindo o site em http://localhost:3000  (painel: veja data\CHAVE-DO-PAINEL.txt)
call npm start
pause
