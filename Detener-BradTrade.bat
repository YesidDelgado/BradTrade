@echo off
cd /d "%~dp0"
node scripts\stop.ts
"%SystemRoot%\System32\timeout.exe" /t 3 >nul 2>nul
