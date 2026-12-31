# PowerShell 5.1+, clientmod/build.ps1 - compiles the TikTok Box Autobuild Fabric client mod.
# Usage: powershell -ExecutionPolicy Bypass -File clientmod\build.ps1 [-NoInstall]
# Output: clientmod\build\TikTokBoxAutobuild.jar (+ copy of Baritone and the mod in %APPDATA%\.minecraft\mods)

param(
    [string]$BaritoneJar = '',
    [string]$FabricLoaderJar = '',
    [string]$FabricApiDir = '',
    [string]$ModsDir = '',
    [switch]$NoInstall
)

$ErrorActionPreference = 'Stop'
$Here = $PSScriptRoot
if (-not $ModsDir) { $ModsDir = Join-Path $env:APPDATA '.minecraft\mods' }

function Find-JdkBin {
    if ($env:JAVA_HOME -and (Test-Path (Join-Path $env:JAVA_HOME 'bin\javac.exe'))) { return (Join-Path $env:JAVA_HOME 'bin') }
    $cmd = Get-Command javac.exe -ErrorAction SilentlyContinue
    if ($cmd) { return (Split-Path -Parent $cmd.Source) }
    $roots = @("$env:ProgramFiles\Eclipse Adoptium", "$env:ProgramFiles\Java", "$env:ProgramFiles\Microsoft", "$env:ProgramFiles\BellSoft", "$env:ProgramFiles\Zulu")
    foreach ($root in $roots) {
        if (-not (Test-Path $root)) { continue }
        $candidates = Get-ChildItem $root -Directory -ErrorAction SilentlyContinue | Where-Object { $_.Name -match 'jdk-?(17|21|22)' } | Sort-Object Name -Descending
        foreach ($candidate in $candidates) {
            $bin = Join-Path $candidate.FullName 'bin'
            if (Test-Path (Join-Path $bin 'javac.exe')) { return $bin }
        }
    }
    throw 'JDK 17+ not found. Set JAVA_HOME or install Eclipse Adoptium JDK.'
}

$JdkBin = Find-JdkBin
$Javac = Join-Path $JdkBin 'javac.exe'
$JarTool = Join-Path $JdkBin 'jar.exe'

if (-not $BaritoneJar) {
    $candidates = @(
        (Join-Path $Here 'libs\baritone-unoptimized-fabric-1.10.4.jar'),
        (Join-Path (Split-Path -Parent $Here) 'bundle\mods\baritone-unoptimized-fabric-1.10.4.jar'),
        (Join-Path $env:TEMP 'opencode\baritone\baritone-unoptimized-fabric-1.10.4.jar')
    )
    $BaritoneJar = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
}
if (-not $BaritoneJar -or -not (Test-Path $BaritoneJar)) {
    throw 'Baritone jar not found. Pass -BaritoneJar <path to baritone-unoptimized-fabric-1.10.4.jar>.'
}

if (-not $FabricLoaderJar) {
    $FabricLoaderJar = Join-Path $env:APPDATA '.minecraft\libraries\net\fabricmc\fabric-loader\0.17.2\fabric-loader-0.17.2.jar'
}
if (-not (Test-Path $FabricLoaderJar)) {
    throw "Fabric Loader jar not found: $FabricLoaderJar"
}

if (-not $FabricApiDir) {
    $candidates = @(
        (Join-Path $Here 'libs\fabric-api-modules'),
        (Join-Path $env:TEMP 'opencode\fabricapi\extracted\META-INF\jars')
    )
    $FabricApiDir = $candidates | Where-Object { Test-Path $_ } | Select-Object -First 1
}
if (-not $FabricApiDir -or -not (Test-Path $FabricApiDir)) {
    throw 'Fabric API module jars not found. Pass -FabricApiDir <dir with fabric-*.jar>.'
}
$FabricApiJars = @(Get-ChildItem $FabricApiDir -Filter '*.jar' | ForEach-Object { $_.FullName })
if ($FabricApiJars.Count -eq 0) { throw "No fabric-*.jar modules in $FabricApiDir" }

$BuildDir = Join-Path $Here 'build'
$StubOut = Join-Path $BuildDir 'stubs'
$ClassOut = Join-Path $BuildDir 'classes'
$OutJar = Join-Path $BuildDir 'TikTokBoxAutobuild.jar'
if (Test-Path $BuildDir) { Remove-Item -Recurse -Force $BuildDir }
New-Item -ItemType Directory -Force -Path $StubOut | Out-Null
New-Item -ItemType Directory -Force -Path $ClassOut | Out-Null

$StubSources = @(Get-ChildItem (Join-Path $Here 'stubs') -Recurse -Filter '*.java' | ForEach-Object { $_.FullName })
& $Javac --release 17 -encoding UTF-8 -d $StubOut @StubSources
if ($LASTEXITCODE -ne 0) { throw 'Stub compilation failed.' }

$ModSources = @(Get-ChildItem (Join-Path $Here 'src') -Recurse -Filter '*.java' | ForEach-Object { $_.FullName })
$CpParts = @($StubOut, $BaritoneJar, $FabricLoaderJar) + $FabricApiJars
$Classpath = $CpParts -join ';'
& $Javac --release 17 -encoding UTF-8 -cp $Classpath -d $ClassOut @ModSources
if ($LASTEXITCODE -ne 0) { throw 'Mod compilation failed.' }

Copy-Item (Join-Path $Here 'fabric.mod.json') (Join-Path $ClassOut 'fabric.mod.json') -Force
& $JarTool --create --file $OutJar -C $ClassOut .
if ($LASTEXITCODE -ne 0) { throw 'Jar packaging failed.' }
Write-Host "Built $OutJar $((Get-Item $OutJar).Length) bytes"

if (-not $NoInstall) {
    New-Item -ItemType Directory -Force -Path $ModsDir | Out-Null
    $BaritoneTarget = Join-Path $ModsDir (Split-Path -Leaf $BaritoneJar)
    Copy-Item $BaritoneJar $BaritoneTarget -Force
    Copy-Item $OutJar (Join-Path $ModsDir 'TikTokBoxAutobuild.jar') -Force
    Write-Host "Installed $(Split-Path -Leaf $BaritoneTarget) and TikTokBoxAutobuild.jar into $ModsDir"
}
