@echo off
title Ofertou - Mercado Livre 24 horas (nao feche)
rem Mantem aberto, na VPS, o Chrome com a extensao do Ofertou que traz as ofertas do Mercado Livre.
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\mineracao-ml-vps.ps1" %*
echo.
pause
