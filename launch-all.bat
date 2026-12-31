@echo off
chcp 65001 >nul
title TikTok Box 10x10x10 — запуск эфира
cd /d "%~dp0"

set "SERVER_DIR=%~dp0mc-server"
set "ADMIN_URL=http://localhost:3000/admin"
set "RCON_HOST=127.0.0.1"
set "RCON_PORT=25575"
set "BRIDGE_HOST=127.0.0.1"
set "BRIDGE_PORT=3000"
set "WAIT_SECONDS=300"

where node.exe >nul 2>nul
if errorlevel 1 goto no_node

if not exist "%~dp0dist\index.js" goto no_bridge_build
if not exist "%SERVER_DIR%\run.bat" goto no_server

echo ============================================================
echo   TikTok Box 10x10x10 — запуск эфира в один клик
echo ============================================================
echo   Папка сервера: %SERVER_DIR%
echo   RCON:          %RCON_HOST%:%RCON_PORT%
echo   Админка:       %ADMIN_URL%
echo.

rem --- 1. Проверяем, открыт ли уже RCON -------------------------------------
call :check_rcon
if "%RCON_OPEN%"=="1" goto rcon_already

echo [1/4] RCON закрыт — запускаю сервер: %SERVER_DIR%\run.bat
start "PaperMC 1.20.4 - TikTok Box" /D "%SERVER_DIR%" cmd /c "run.bat"
echo       Окно сервера открыто. Ждём запуска RCON (до %WAIT_SECONDS% с)...
set /a WAITED=0
set /a LAST_REPORT=0

:wait_rcon
if %WAITED% GEQ %WAIT_SECONDS% goto rcon_timeout
timeout /t 2 /nobreak >nul
set /a WAITED+=2
call :check_rcon
if "%RCON_OPEN%"=="1" goto rcon_ready
set /a SINCE=WAITED-LAST_REPORT
if %SINCE% GEQ 15 echo       ...ожидание RCON: %WAITED% с из %WAIT_SECONDS% с
if %SINCE% GEQ 15 set /a LAST_REPORT=WAITED
goto wait_rcon

:rcon_already
echo [1/4] RCON %RCON_HOST%:%RCON_PORT% уже открыт — сервер не запускаю.
echo       Используется уже работающий сервер Minecraft.
goto rcon_ready

:rcon_ready
echo [2/4] RCON %RCON_HOST%:%RCON_PORT% доступен.
goto bridge

:rcon_timeout
echo.
echo [ОШИБКА] RCON не поднялся за %WAIT_SECONDS% секунд.
echo Проверьте окно сервера "PaperMC 1.20.4 - TikTok Box": нет ли ошибки Java
echo или нехватки памяти. Первый запуск может занимать до 2-3 минут.
echo После исправления запустите launch-all.bat снова.
pause
exit /b 1

:bridge
rem --- 2. Проверяем, не запущен ли уже мост на порту 3000 ----------------
call :check_bridge
if "%BRIDGE_OPEN%"=="1" goto bridge_already

echo [3/4] Запускаю мост: node dist\index.js
start "TikTok LIVE - Minecraft Bridge" /D "%~dp0" cmd /c "node dist\index.js"
set /a BWAITED=0

:wait_bridge
if %BWAITED% GEQ 40 goto bridge_timeout
timeout /t 1 /nobreak >nul
set /a BWAITED+=1
call :check_bridge
if "%BRIDGE_OPEN%"=="1" goto bridge_ready
goto wait_bridge

:bridge_already
echo [3/4] Мост уже работает на %BRIDGE_HOST%:%BRIDGE_PORT% — второй не запускаю.
goto bridge_ready

:bridge_ready
echo [4/4] Мост отвечает. Открываю админку: %ADMIN_URL%
start "" "%ADMIN_URL%"
timeout /t 3 /nobreak >nul
exit /b 0

:bridge_timeout
echo.
echo [ОШИБКА] Мост не ответил на http://%BRIDGE_HOST%:%BRIDGE_PORT%/api/state за 40 секунд.
echo Посмотрите окно "TikTok LIVE - Minecraft Bridge" — там должна быть причина.
echo Частые причины: порт 3000 занят другим процессом, не выполнен npm install.
pause
exit /b 1

:no_node
echo [ОШИБКА] Node.js не найден в PATH. Сначала запустите install.bat.
pause
exit /b 1

:no_bridge_build
echo [ОШИБКА] Мост ещё не собран: нет файла dist\index.js.
echo Сначала запустите install.bat.
pause
exit /b 1

:no_server
echo [ОШИБКА] Сервер не установлен: нет файла %SERVER_DIR%\run.bat.
echo Сначала запустите install.bat.
pause
exit /b 1

rem ===========================================================================
:check_rcon
set "RCON_OPEN=0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "try { $c = New-Object System.Net.Sockets.TcpClient; $c.Connect('%RCON_HOST%', %RCON_PORT%); $c.Close(); exit 0 } catch { exit 1 }" >nul 2>nul
if not errorlevel 1 set "RCON_OPEN=1"
exit /b 0

:check_bridge
set "BRIDGE_OPEN=0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://%BRIDGE_HOST%:%BRIDGE_PORT%/api/state' -TimeoutSec 3; if ($r.StatusCode -eq 200) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>nul
if not errorlevel 1 set "BRIDGE_OPEN=1"
exit /b 0
