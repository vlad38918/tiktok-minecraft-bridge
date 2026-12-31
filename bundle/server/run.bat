@echo off
chcp 65001 >nul
title PaperMC 1.20.4 — TikTok Box Server
cd /d "%~dp0"

set "JAVA_EXE="
for /f "delims=" %%J in ('where java 2^>nul') do if not defined JAVA_EXE set "JAVA_EXE=%%J"

if not defined JAVA_EXE if defined JAVA_HOME if exist "%JAVA_HOME%\bin\java.exe" set "JAVA_EXE=%JAVA_HOME%\bin\java.exe"

if not defined JAVA_EXE (
    for %%R in ("%ProgramFiles%\Eclipse Adoptium" "%ProgramFiles%\Java" "%ProgramFiles%\Microsoft" "%ProgramFiles%\BellSoft" "%ProgramFiles%\Zulu" "%ProgramFiles%\AdoptOpenJDK" "%LOCALAPPDATA%\Programs\Eclipse Adoptium") do (
        if not defined JAVA_EXE if exist "%%~R" (
            for /d %%D in ("%%~R\*21*" "%%~R\*17*") do (
                if not defined JAVA_EXE if exist "%%~D\bin\java.exe" set "JAVA_EXE=%%~D\bin\java.exe"
            )
        )
    )
)

if not defined JAVA_EXE (
    echo [ОШИБКА] Java 17 или 21 не найдена.
    echo Установите Adoptium Temurin 21 ^(или 17^): https://adoptium.net/temurin/releases/
    echo Если Java уже установлена, добавьте её папку bin в PATH или задайте JAVA_HOME.
    pause
    exit /b 1
)

set "PAPER_JAR=paper.jar"
if not exist "paper.jar" if exist "paper-1.20.4-499.jar" set "PAPER_JAR=paper-1.20.4-499.jar"
if not exist "%PAPER_JAR%" (
    echo [ОШИБКА] Файл paper.jar не найден в папке сервера: %CD%
    echo Положите сюда PaperMC 1.20.4 ^(paper-1.20.4-*.jar^) и переименуйте в paper.jar.
    pause
    exit /b 1
)

echo Java:    %JAVA_EXE%
echo Сервер:  %CD%\%PAPER_JAR%
echo Память:  2 ГБ ^(-Xms2G -Xmx2G^)
echo RCON:    127.0.0.1:25575 ^| online-mode=false ^| порт сервера: 25565
echo.
"%JAVA_EXE%" -Xms2G -Xmx2G -XX:+UseG1GC -Dfile.encoding=UTF-8 -jar "%PAPER_JAR%" nogui

echo.
echo Сервер остановлен.
pause
