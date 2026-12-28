@echo off
title Actualizar BradTrade
cd /d "%~dp0"
node scripts\update.ts
pause
