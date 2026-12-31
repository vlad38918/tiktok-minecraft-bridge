# PowerShell 5.1+, plugin/glass-shell-guard/build.ps1 - compiles GlassShellGuard against the local Paper 1.20.4 API.
# Usage: powershell -ExecutionPolicy Bypass -File plugin\glass-shell-guard\build.ps1 [-ServerDir "D:\MC_TikTok_Server"]
# Output: GlassShellGuard.jar next to this script and a copy in <ServerDir>\plugins\GlassShellGuard.jar
param(
    [string]$ServerDir = '',
    [string]$JavaHome = ''
)

$ErrorActionPreference = 'Stop'
$Here = $PSScriptRoot
if (-not $ServerDir) {
    $portableCandidate = Join-Path (Split-Path -Parent (Split-Path -Parent $Here)) 'mc-server'
    if (Test-Path (Join-Path $portableCandidate 'libraries')) { $ServerDir = $portableCandidate }
    elseif (Test-Path 'D:\MC_TikTok_Server') { $ServerDir = 'D:\MC_TikTok_Server' }
    else { $ServerDir = $portableCandidate }
}

function Find-JdkBin {
    param([string]$Hint)
    if ($Hint -and (Test-Path (Join-Path $Hint 'bin\javac.exe'))) { return (Join-Path $Hint 'bin') }
    if ($env:JAVA_HOME -and (Test-Path (Join-Path $env:JAVA_HOME 'bin\javac.exe'))) { return (Join-Path $env:JAVA_HOME 'bin') }
    $cmd = Get-Command javac.exe -ErrorAction SilentlyContinue
    if ($cmd) { return (Split-Path -Parent $cmd.Source) }
    $roots = @("$env:ProgramFiles\Eclipse Adoptium", "$env:ProgramFiles\Java", "$env:ProgramFiles\Microsoft", "$env:ProgramFiles\BellSoft", "$env:ProgramFiles\Zulu")
    foreach ($root in $roots) {
        if (Test-Path $root) {
            $candidate = Get-ChildItem $root -Directory | Where-Object { $_.Name -match '21|17' } | Sort-Object Name -Descending | Select-Object -First 1
            if ($candidate -and (Test-Path (Join-Path $candidate.FullName 'bin\javac.exe'))) { return (Join-Path $candidate.FullName 'bin') }
        }
    }
    throw 'JDK 17/21 not found (javac.exe). Install Temurin JDK 21 or pass -JavaHome.'
}

$JdkBin = Find-JdkBin -Hint $JavaHome
$ApiJar = Join-Path $ServerDir 'libraries\io\papermc\paper\paper-api\1.20.4-R0.1-SNAPSHOT\paper-api-1.20.4-R0.1-SNAPSHOT.jar'
if (-not (Test-Path $ApiJar)) {
    $found = Get-ChildItem (Join-Path $ServerDir 'libraries') -Recurse -Filter 'paper-api-*.jar' -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $found) { throw "paper-api jar not found under $ServerDir\libraries. Start the Paper 1.20.4 server once so libraries are downloaded." }
    $ApiJar = $found.FullName
}

$BuildDir = Join-Path $Here 'build'
$ClassesDir = Join-Path $BuildDir 'classes'
if (Test-Path $BuildDir) { Remove-Item $BuildDir -Recurse -Force }
New-Item -ItemType Directory -Path $ClassesDir | Out-Null

# paper-api references Adventure/Kyori types in its public signatures, so those jars are needed too.
$KyoriJars = @(Get-ChildItem (Join-Path $ServerDir 'libraries') -Recurse -Filter '*.jar' -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -match '\\io\\papermc\\|\\net\\kyori\\|\\io\\leangen\\|\\org\\jetbrains\\' } |
    ForEach-Object { $_.FullName })
$Classpath = (@($ApiJar) + $KyoriJars) -join ';'

$Sources = @(Get-ChildItem (Join-Path $Here 'src') -Recurse -Filter '*.java' | ForEach-Object { $_.FullName })
if ($Sources.Count -eq 0) { throw 'No .java sources found under src\' }

Write-Host "javac:  $(Join-Path $JdkBin 'javac.exe')"
Write-Host "api:    $ApiJar"
& (Join-Path $JdkBin 'javac.exe') --release 17 -encoding UTF-8 -cp $Classpath -d $ClassesDir @Sources
if ($LASTEXITCODE -ne 0) { throw 'javac failed' }
Copy-Item (Join-Path $Here 'plugin.yml') (Join-Path $ClassesDir 'plugin.yml') -Force

$JarOut = Join-Path $Here 'GlassShellGuard.jar'
if (Test-Path $JarOut) { Remove-Item $JarOut -Force }
& (Join-Path $JdkBin 'jar.exe') --create --file $JarOut -C $ClassesDir .
if ($LASTEXITCODE -ne 0) { throw 'jar failed' }
Write-Host "Built:  $JarOut"

$PluginsDir = Join-Path $ServerDir 'plugins'
if (-not (Test-Path $PluginsDir)) { New-Item -ItemType Directory -Path $PluginsDir | Out-Null }
Copy-Item $JarOut (Join-Path $PluginsDir 'GlassShellGuard.jar') -Force
Write-Host "Copied: $(Join-Path $PluginsDir 'GlassShellGuard.jar')"
