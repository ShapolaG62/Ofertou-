@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo Gerando uma nova chave de acesso do painel...
node src\painel-acesso.js nova-chave
echo A chave antiga deixou de valer. Guarde a nova e apague o arquivo data\CHAVE-DO-PAINEL.txt
pause
