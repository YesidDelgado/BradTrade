@echo off
setlocal
title BradTrade
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Falta Node.js 22.18 o mas reciente. Descargalo en https://nodejs.org, instalalo y vuelve a abrir este archivo.
  echo.
  pause
  exit /b 1
)
if not exist "node_modules\fastify" (
  echo  Primera vez: instalando lo necesario. Tarda unos minutos.
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo.
    echo  No se pudo instalar. Revisa tu conexion a internet y vuelve a intentarlo.
    pause
    exit /b 1
  )
)
node scripts\start.ts
if errorlevel 1 pause
