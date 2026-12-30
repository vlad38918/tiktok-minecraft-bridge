@echo off
chcp 65001 >nul
title TikTok LIVE -> Minecraft Bridge
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 goto no_node

node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=12)?0:1)"
if errorlevel 1 goto old_node

if exist "node_modules\rcon-client" goto deps_ok
echo [1/3] Установка зависимостей ^(npm install^)...
call npm install --no-audit --no-fund
if errorlevel 1 goto npm_fail
goto build

:deps_ok
echo [1/3] Зависимости уже установлены.

:build
echo [2/3] Сборка TypeScript ^(npm run build^)...
call npm run build
if errorlevel 1 goto build_fail

echo [3/3] Проверка RCON 127.0.0.1:25575...
powershell -NoProfile -ExecutionPolicy Bypass -Command "try { $c = New-Object System.Net.Sockets.TcpClient; $c.Connect('127.0.0.1', 25575); $c.Close(); exit 0 } catch { exit 1 }"
if errorlevel 1 (
    echo [ПРЕДУПРЕЖДЕНИЕ] RCON недоступен. Запустите D:\MC_TikTok_Server\run.bat.
    echo Мост продолжит работу и подключится к RCON автоматически, когда сервер поднимется.
) else (
    echo RCON доступен.
)

echo.
echo Админ-панель:  http://localhost:3000/admin
echo Оверлей OBS:  http://localhost:3000/overlay
echo Для остановки нажмите Ctrl+C.
echo.
node dist\index.js
echo.
echo Мост остановлен.
pause
exit /b 0

:no_node
echo [ОШИБКА] Node.js не найден в PATH.
echo Установите Node.js 22.12 или новее: https://nodejs.org/
echo После установки перезапустите start.bat.
pause
exit /b 1

:old_node
echo [ОШИБКА] Версия Node.js слишком старая. Нужен Node.js 22.12 или новее.
for /f "delims=" %%v in ('node --version') do echo Текущая версия: %%v
echo Скачать: https://nodejs.org/
pause
exit /b 1

:npm_fail
echo [ОШИБКА] npm install завершился с ошибкой. Проверьте интернет и права доступа к папке.
pause
exit /b 1

:build_fail
echo [ОШИБКА] Сборка TypeScript не удалась. Смотрите сообщения выше.
pause
exit /b 1
