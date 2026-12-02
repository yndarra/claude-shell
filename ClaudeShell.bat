@echo off
chcp 65001 >nul
rem Запуск Claude Shell. Установленное приложение (npm run install-app) — сразу его:
rem у него своё имя и значок, его можно закрепить на панели задач и в «Пуске».
rem Иначе — Electron из папки разработки (если интерфейс ещё не собран — сначала собираем).
cd /d "%~dp0"
if exist "%USERPROFILE%\AppData\Local\Programs\Claude Shell\Claude Shell.exe" (
  if not exist "dist\index.html" call npx vite build || goto :fail
  start "" "%USERPROFILE%\AppData\Local\Programs\Claude Shell\Claude Shell.exe"
  exit /b 0
)
if not exist "node_modules\electron\dist\electron.exe" (
  echo Нет Electron - ставлю зависимости...
  call npm install || goto :fail
  call node node_modules\electron\install.js || goto :fail
)
if not exist "dist\index.html" (
  echo Собираю интерфейс...
  call npx vite build || goto :fail
)
start "" "%~dp0node_modules\electron\dist\electron.exe" "%~dp0."
exit /b 0
:fail
echo Ошибка запуска.
pause
