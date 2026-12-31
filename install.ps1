# PowerShell 5.1+, install.ps1 - portable installer for TikTok Box (bridge + PaperMC 1.20.4 + plugins + client mods).
# Default server folder: .\mc-server next to this script. Existing D:\MC_TikTok_Server is never touched.
param(
    [string]$ServerDir = '',
    [string]$ModsDir = '',
    [string]$StreamerNick = '',
    [switch]$SkipNpm,
    [switch]$SkipMods,
    [switch]$NonInteractive
)

$ErrorActionPreference = 'Continue'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch { }
$OutputEncoding = [Text.Encoding]::UTF8
$ProgressPreference = 'SilentlyContinue'

$Root = $PSScriptRoot
if (-not $ServerDir) { $ServerDir = Join-Path $Root 'mc-server' }
if (-not $ModsDir) { $ModsDir = Join-Path $env:APPDATA '.minecraft\mods' }
$BundleDir = Join-Path $Root 'bundle'
$PaperName = 'paper-1.20.4-499.jar'
$PaperSha = 'cabed3ae77cf55deba7c7d8722bc9cfd5e991201c211665f9265616d9fe5c77b'
$PaperMetaUrl = 'https://fill.papermc.io/v3/projects/paper/versions/1.20.4/builds/499'

function Write-Step {
    param([string]$Text)
    Write-Host ''
    Write-Host "== $Text ==" -ForegroundColor Cyan
}
function Write-Ok {
    param([string]$Text)
    Write-Host "  [OK] $Text" -ForegroundColor Green
}
function Write-Note {
    param([string]$Text)
    Write-Host "  $Text"
}
function Write-Warn {
    param([string]$Text)
    Write-Host "  [ВНИМАНИЕ] $Text" -ForegroundColor Yellow
}
function Write-Err {
    param([string]$Text)
    Write-Host "  [ОШИБКА] $Text" -ForegroundColor Red
}

function Find-JavaExe {
    $cmd = Get-Command java.exe -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    if ($env:JAVA_HOME) {
        $candidate = Join-Path $env:JAVA_HOME 'bin\java.exe'
        if (Test-Path $candidate) { return $candidate }
    }
    $roots = @(
        "$env:ProgramFiles\Eclipse Adoptium", "$env:ProgramFiles\Java", "$env:ProgramFiles\Microsoft",
        "$env:ProgramFiles\BellSoft", "$env:ProgramFiles\Zulu", "$env:ProgramFiles\AdoptOpenJDK",
        "$env:LOCALAPPDATA\Programs\Eclipse Adoptium"
    )
    foreach ($root in $roots) {
        if (-not (Test-Path $root)) { continue }
        $candidates = Get-ChildItem $root -Directory -ErrorAction SilentlyContinue |
            Where-Object { $_.Name -match '21|17' } | Sort-Object Name -Descending
        foreach ($candidate in $candidates) {
            $exe = Join-Path $candidate.FullName 'bin\java.exe'
            if (Test-Path $exe) { return $exe }
        }
    }
    return $null
}

function Get-JavaMajor {
    param([string]$JavaExe)
    try {
        $lines = @(& $JavaExe -version 2>&1 | ForEach-Object { "$_" })
        $text = $lines -join "`n"
        if ($text -match 'version "(\d+)(?:\.(\d+))?') {
            $major = [int]$Matches[1]
            if ($major -eq 1 -and $Matches[2]) { $major = [int]$Matches[2] }
            return $major
        }
    } catch { }
    return 0
}

function Get-NodeExe {
    $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    foreach ($base in @($env:ProgramFiles, ${env:ProgramFiles(x86)}, (Join-Path $env:LOCALAPPDATA 'Programs'))) {
        $candidate = Join-Path $base 'nodejs\node.exe'
        if (Test-Path $candidate) { return $candidate }
    }
    return $null
}

function Get-NpmCli {
    param([string]$NodeExe)
    $nodeDir = Split-Path -Parent $NodeExe
    $cli = Join-Path $nodeDir 'node_modules\npm\bin\npm-cli.js'
    if (Test-Path $cli) { return $cli }
    $cmd = Get-Command npm.cmd -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    return $null
}

Write-Host '============================================================' -ForegroundColor Cyan
Write-Host '  TikTok Box 10x10x10 - установка портативной версии' -ForegroundColor Cyan
Write-Host '============================================================' -ForegroundColor Cyan
Write-Note "Папка проекта:   $Root"
Write-Note "Папка сервера:   $ServerDir"
Write-Note "Папка модов MC:  $ModsDir"

# --- 1. Requirements -------------------------------------------------------
Write-Step 'Шаг 1/6. Проверка Node.js (>= 20) и Java (>= 17)'

$nodeExe = Get-NodeExe
$nodeMajor = 0
$nodeVersion = ''
if ($nodeExe) {
    try {
        $nodeVersion = (& $nodeExe -e "process.stdout.write(process.versions.node)").Trim()
        $nodeMajor = [int]($nodeVersion.Split('.')[0])
    } catch { $nodeMajor = 0 }
}
if (-not $nodeExe -or $nodeMajor -lt 20) {
    Write-Err 'Node.js не найден или версия ниже 20.'
    Write-Host ''
    Write-Host '  Как исправить:' -ForegroundColor Yellow
    Write-Host '   1. Скачайте Node.js LTS (рекомендуется 22 или новее): https://nodejs.org/'
    Write-Host '   2. Запустите установщик Windows (.msi) и нажмите Next -> Install.'
    Write-Host '   3. Закройте это окно и запустите install.bat заново.'
    if ($nodeExe) { Write-Host "   Текущая версия Node.js: $nodeVersion (нужна 20 или новее)." }
    Write-Host '   Примечание: мосту нужен Node.js 22.12+ (пакет rcon-client@5), 20 подходит только как минимум.'
    Write-Host ''
} else {
    if ($nodeMajor -lt 23) {
        $parts = $nodeVersion.Split('.')
        $minor = 0
        if ($parts.Length -ge 2) { $minor = [int]$parts[1] }
        if ($nodeMajor -lt 22 -or ($nodeMajor -eq 22 -and $minor -lt 12)) {
            Write-Warn "Node.js $nodeVersion найден, но мосту рекомендуется 22.12 или новее (https://nodejs.org/)."
        }
    }
    Write-Ok "Node.js $nodeVersion ($nodeExe)"
}

$javaExe = Find-JavaExe
$javaMajor = 0
if ($javaExe) { $javaMajor = Get-JavaMajor -JavaExe $javaExe }
if (-not $javaExe -or $javaMajor -lt 17) {
    Write-Err 'Java не найдена или версия ниже 17.'
    Write-Host ''
    Write-Host '  Как исправить:' -ForegroundColor Yellow
    Write-Host '   1. Скачайте Eclipse Adoptium Temurin 21 (JDK или JRE): https://adoptium.net/temurin/releases/'
    Write-Host '   2. Установите с галочкой "Add to PATH" (или задайте переменную JAVA_HOME).'
    Write-Host '   3. Закройте это окно и запустите install.bat заново.'
    if ($javaExe) { Write-Host "   Текущая версия Java: $javaMajor (нужна 17 или новее)." }
    Write-Host ''
} else {
    Write-Ok "Java $javaMajor ($javaExe)"
}

if ((-not $nodeExe -or $nodeMajor -lt 20) -or (-not $javaExe -or $javaMajor -lt 17)) {
    Write-Err 'Установка остановлена: установите недостающие программы и повторите запуск install.bat.'
    exit 1
}

# --- 2. Server folder, templates, plugin, Paper ----------------------------
Write-Step 'Шаг 2/6. Сервер Minecraft: папка, шаблоны, плагин, PaperMC 1.20.4 build 499'

$bundleServer = Join-Path $BundleDir 'server'
foreach ($need in @('eula.txt', 'server.properties', 'run.bat', 'GlassShellGuard.jar')) {
    if (-not (Test-Path (Join-Path $bundleServer $need))) {
        Write-Err "В bundle\server отсутствует файл $need. Пересоберите/распакуйте portable-пакет полностью."
        exit 1
    }
}

New-Item -ItemType Directory -Force -Path $ServerDir | Out-Null
$pluginsDir = Join-Path $ServerDir 'plugins'
New-Item -ItemType Directory -Force -Path $pluginsDir | Out-Null

Copy-Item (Join-Path $bundleServer 'eula.txt') (Join-Path $ServerDir 'eula.txt') -Force
Copy-Item (Join-Path $bundleServer 'run.bat') (Join-Path $ServerDir 'run.bat') -Force
if (-not (Test-Path (Join-Path $ServerDir 'server.properties'))) {
    Copy-Item (Join-Path $bundleServer 'server.properties') (Join-Path $ServerDir 'server.properties') -Force
    Write-Ok 'server.properties скопирован'
} else {
    Write-Note 'server.properties уже существует - оставлен без изменений'
}
Copy-Item (Join-Path $bundleServer 'GlassShellGuard.jar') (Join-Path $pluginsDir 'GlassShellGuard.jar') -Force
Write-Ok 'eula.txt, run.bat, plugins\GlassShellGuard.jar скопированы'

$paperJar = Join-Path $ServerDir $PaperName
$needDownload = $true
if (Test-Path $paperJar) {
    $existing = (Get-Item $paperJar).Length
    if ($existing -gt 40000000) {
        $hash = (Get-FileHash $paperJar -Algorithm SHA256).Hash.ToLower()
        if ($hash -eq $PaperSha) {
            $needDownload = $false
            Write-Ok "$PaperName уже на месте (SHA-256 совпадает)"
        } else {
            Write-Warn "$PaperName есть, но контрольная сумма не совпадает - скачиваю заново"
        }
    }
}

if ($needDownload) {
    $url = $null
    $sha = $PaperSha
    try {
        $meta = Invoke-RestMethod -Uri $PaperMetaUrl -Headers @{ 'User-Agent' = 'portable-box-installer/1.3.0' } -TimeoutSec 30
        $dl = $meta.downloads.'server:default'
        if ($dl -and $dl.url) { $url = [string]$dl.url }
        if ($dl -and $dl.checksums -and $dl.checksums.sha256) { $sha = [string]$dl.checksums.sha256 }
    } catch {
        Write-Warn "Не удалось получить метаданные PaperMC ($($_.Exception.Message)); пробую прямой URL."
    }
    if (-not $url) {
        $url = "https://fill-data.papermc.io/v1/objects/$sha/paper-1.20.4-499.jar"
    }
    $part = "$paperJar.part"
    if (Test-Path $part) { Remove-Item $part -Force -ErrorAction SilentlyContinue }
    Write-Note "Скачивание PaperMC 1.20.4 build 499 (~41 МБ): $url"
    try {
        Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $part -Headers @{ 'User-Agent' = 'portable-box-installer/1.3.0' } -TimeoutSec 600
    } catch {
        if (Test-Path $part) { Remove-Item $part -Force -ErrorAction SilentlyContinue }
        Write-Err "Не удалось скачать PaperMC: $($_.Exception.Message)"
        Write-Host '  Скачайте вручную: https://papermc.io/downloads/paper (версия 1.20.4, build 499)' -ForegroundColor Yellow
        Write-Host "  и положите файл как: $paperJar" -ForegroundColor Yellow
        Write-Host '  Затем запустите install.bat снова.'
        exit 1
    }
    $got = (Get-FileHash $part -Algorithm SHA256).Hash.ToLower()
    if ($got -ne $sha) {
        Remove-Item $part -Force -ErrorAction SilentlyContinue
        Write-Err "Контрольная сумма PaperMC не совпала (получено $got, ожидалось $sha). Скачайте файл вручную: https://papermc.io/downloads/paper"
        exit 1
    }
    Move-Item $part $paperJar -Force
    Write-Ok "$PaperName скачан и проверен (SHA-256)"
}

# --- 3. Client mods --------------------------------------------------------
Write-Step 'Шаг 3/6. Моды клиента Minecraft (TikTokBoxAutobuild + Baritone)'
$bundleMods = Join-Path $BundleDir 'mods'
$modNames = @('TikTokBoxAutobuild.jar', 'baritone-unoptimized-fabric-1.10.4.jar')
$modsOk = $true
foreach ($m in $modNames) {
    if (-not (Test-Path (Join-Path $bundleMods $m))) {
        Write-Err "В bundle\mods отсутствует $m"
        $modsOk = $false
    }
}
if (-not $modsOk) { exit 1 }

if ($SkipMods) {
    Write-Warn 'Копирование модов пропущено (-SkipMods)'
} else {
    New-Item -ItemType Directory -Force -Path $ModsDir | Out-Null
    foreach ($m in $modNames) {
        Copy-Item (Join-Path $bundleMods $m) (Join-Path $ModsDir $m) -Force
        Write-Ok "$m -> $ModsDir"
    }
    $fabricApi = @(Get-ChildItem $ModsDir -Filter 'fabric-api-*.jar' -ErrorAction SilentlyContinue)
    if ($fabricApi.Count -eq 0) {
        Write-Warn "Fabric API не найден в $ModsDir. Для мода авто-застройки установите Fabric Loader 0.17.x (1.20.4) и Fabric API 0.97.3+1.20.4: https://modrinth.com/mod/fabric-api"
    } else {
        Write-Ok "Fabric API найден: $($fabricApi[0].Name)"
    }
}

# --- 4. npm install + build ------------------------------------------------
Write-Step 'Шаг 4/6. Зависимости моста (npm install) и сборка TypeScript (npm run build)'
if ($SkipNpm) {
    Write-Warn 'npm install / npm run build пропущены (-SkipNpm)'
} else {
    $npmCli = Get-NpmCli -NodeExe $nodeExe
    if (-not $npmCli) {
        Write-Err 'npm не найден рядом с Node.js. Переустановите Node.js с https://nodejs.org/'
        exit 1
    }
    Push-Location $Root
    try {
        if ($npmCli.EndsWith('.js')) {
            Write-Note 'npm install...'
            & $nodeExe $npmCli install --no-audit --no-fund
            $installCode = $LASTEXITCODE
            if ($installCode -ne 0) {
                Write-Err "npm install завершился с ошибкой (код $installCode). Проверьте интернет и права на папку $Root."
                exit 1
            }
            Write-Note 'npm run build...'
            & $nodeExe $npmCli run build
            $buildCode = $LASTEXITCODE
            if ($buildCode -ne 0) {
                Write-Err "npm run build завершился с ошибкой (код $buildCode)."
                exit 1
            }
        } else {
            Write-Note 'npm install...'
            & $npmCli install --no-audit --no-fund
            $installCode = $LASTEXITCODE
            if ($installCode -ne 0) {
                Write-Err "npm install завершился с ошибкой (код $installCode). Проверьте интернет и права на папку $Root."
                exit 1
            }
            Write-Note 'npm run build...'
            & $npmCli run build
            $buildCode = $LASTEXITCODE
            if ($buildCode -ne 0) {
                Write-Err "npm run build завершился с ошибкой (код $buildCode)."
                exit 1
            }
        }
    } finally {
        Pop-Location
    }
    if (-not (Test-Path (Join-Path $Root 'dist\index.js'))) {
        Write-Err 'Сборка прошла, но dist\index.js не найден.'
        exit 1
    }
    Write-Ok 'dist\index.js собран'
}

# --- 5. Nick ---------------------------------------------------------------
Write-Step 'Шаг 5/6. Ник стримера в config.json'
$configPath = Join-Path $Root 'config.json'
if (-not (Test-Path $configPath)) {
    Write-Err "config.json не найден в $Root"
    exit 1
}

$nick = $StreamerNick.Trim()
if (-not $nick -and -not $NonInteractive) {
    for ($try = 0; $try -lt 5; $try++) {
        $entered = Read-Host '  Введите ник Minecraft/TLauncher (как в игре, 3-16 символов: буквы, цифры, _)'
        if ($null -eq $entered) { break }
        $entered = $entered.Trim()
        if ($entered -match '^[A-Za-z0-9_]{3,16}$') {
            $nick = $entered
            break
        }
        Write-Warn 'Некорректный ник. Допустимы латинские буквы, цифры и подчёркивание, длина 3-16.'
    }
}

if ($nick) {
    if ($nick -notmatch '^[A-Za-z0-9_]{3,16}$') {
        Write-Err "Некорректный ник '$nick'. Допустимы латинские буквы, цифры и подчёркивание, длина 3-16."
        exit 1
    }
    $cfgText = [IO.File]::ReadAllText($configPath, [Text.Encoding]::UTF8)
    $pattern = '("streamerNick"\s*:\s*")[^"]*(")'
    if ($cfgText -notmatch $pattern) {
        Write-Err 'В config.json не найдено поле "streamerNick".'
        exit 1
    }
    $cfgText = [regex]::Replace($cfgText, $pattern, { param($m) $m.Groups[1].Value + $nick + $m.Groups[2].Value }, 1)
    [IO.File]::WriteAllText($configPath, $cfgText, (New-Object System.Text.UTF8Encoding($false)))
    $check = [IO.File]::ReadAllText($configPath, [Text.Encoding]::UTF8) | ConvertFrom-Json
    if ($check.streamerNick -ne $nick) {
        Write-Err 'Не удалось записать streamerNick в config.json.'
        exit 1
    }
    Write-Ok "streamerNick = $nick"
} else {
    $currentCfg = [IO.File]::ReadAllText($configPath, [Text.Encoding]::UTF8) | ConvertFrom-Json
    if ($currentCfg.streamerNick -and $currentCfg.streamerNick -notmatch 'ВПИШИ') {
        Write-Warn "Ник не изменён, в config.json остался: $($currentCfg.streamerNick)"
    } else {
        Write-Warn 'Ник не задан. Впишите его позже в config.json -> streamerNick или перезапустите install.bat.'
    }
}

# --- 6. Summary ------------------------------------------------------------
Write-Step 'Шаг 6/6. Готово'
Write-Ok "Сервер Minecraft:  $ServerDir"
Write-Ok "Плагин:            $pluginsDir\GlassShellGuard.jar"
Write-Ok "Моды клиента:      $ModsDir"
Write-Ok "Мост:              $Root\dist\index.js"
Write-Host ''
Write-Host '  Дальше:' -ForegroundColor Yellow
Write-Host '   1. Запустите launch-all.bat - он поднимет сервер, мост и откроет админку.'
Write-Host '   2. В Minecraft 1.20.4 (TLauncher: версия 1.20.4 с Fabric) зайдите на localhost:25565.'
Write-Host '   3. В админке введите @username стрима TikTok и нажмите "Подключить".'
Write-Host '   4. Для оверлея добавьте в OBS/TikTok LIVE Studio Browser Source: http://localhost:3000/overlay (1080x1920).'
Write-Host ''
exit 0
