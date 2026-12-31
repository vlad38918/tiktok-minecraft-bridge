@echo off
chcp 65001 >nul
title TikTok Box 10x10x10 — установка
cd /d "%~dp0"

where powershell.exe >nul 2>nul
if errorlevel 1 (
    echo [ОШИБКА] PowerShell не найден в системе.
    echo Установите Windows PowerShell 5.1 или новее и запустите install.bat снова.
    pause
    exit /b 1
)

echo Запуск установщика install.ps1...
echo.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
set "RC=%ERRORLEVEL%"

echo.
if not "%RC%"=="0" (
    echo [ОШИБКА] Установка завершилась с кодом %RC%. Смотрите сообщения выше.
) else (
    echo Установка завершена. Теперь запустите launch-all.bat.
)
pause
exit /b %RC%
