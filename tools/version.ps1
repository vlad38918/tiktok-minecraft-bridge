# PowerShell 5.1+, tools/version.ps1 - local-only git versioning (commit + tag vMAJOR.MINOR.PATCH)
# No remotes, no push. Every shipped change gets a commit and a tag.
# ASCII-only on purpose: Windows PowerShell 5.1 reads BOM-less .ps1 files as ANSI.
param(
    [Parameter(Position = 0)]
    [ValidateSet('snapshot', 'list', 'restore', 'backup', 'status', 'install-hooks', 'auto-tag')]
    [string]$Command = 'status',

    [string]$Message = '',

    [ValidateSet('patch', 'minor', 'major')]
    [string]$Bump = 'patch',

    [string]$Tag = ''
)

# Native git writes progress/fatal lines to stderr; with 'Stop' Windows PowerShell 5.1
# turns those into terminating errors even when redirected. Every git call is checked
# through $LASTEXITCODE and failures are raised explicitly with throw.
$ErrorActionPreference = 'Continue'
$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $RepoRoot

function Get-CurrentTag {
    $t = & git describe --tags --abbrev=0 --match 'v*' 2>$null
    if ($LASTEXITCODE -ne 0 -or -not $t) { return $null }
    return "$t".Trim()
}

function Get-HeadTags {
    $t = & git tag --points-at HEAD --list 'v*' 2>$null
    if (-not $t) { return @() }
    return @($t | Where-Object { $_ })
}

function ConvertTo-Version([string]$text) {
    if ($text -match '^v?(\d+)\.(\d+)\.(\d+)$') {
        return @([int]$Matches[1], [int]$Matches[2], [int]$Matches[3])
    }
    throw "Invalid version tag: '$text' (expected vMAJOR.MINOR.PATCH)"
}

function Get-NextVersion([string]$currentTag, [string]$kind) {
    if (-not $currentTag) {
        switch ($kind) {
            'major' { return 'v1.0.0' }
            'minor' { return 'v0.1.0' }
            default { return 'v0.0.1' }
        }
    }
    $v = ConvertTo-Version $currentTag
    switch ($kind) {
        'major' { return "v$($v[0] + 1).0.0" }
        'minor' { return "v$($v[0]).$($v[1] + 1).0" }
        default { return "v$($v[0]).$($v[1]).$($v[2] + 1)" }
    }
}

function Assert-GitRepo {
    & git rev-parse --is-inside-work-tree *> $null
    if ($LASTEXITCODE -ne 0) { throw "Not a git repository: $RepoRoot (run: git init)" }
}

function Invoke-AutoTag {
    Assert-GitRepo
    $head = & git rev-parse --verify HEAD 2>$null
    if ($LASTEXITCODE -ne 0) { return $null }
    $existing = Get-HeadTags
    if ($existing.Count -gt 0) { return $null }
    $latest = Get-CurrentTag
    $next = Get-NextVersion $latest 'patch'
    & git tag -a $next -m "auto-tag $next"
    if ($LASTEXITCODE -ne 0) { throw "Failed to create tag $next" }
    return $next
}

function Invoke-Snapshot {
    Assert-GitRepo
    if (-not $Message.Trim()) { throw 'Message is required: -Message "<type(scope): summary>"' }

    # Optional explicit version: -Tag vX.Y.Z. Without it the next version is computed from -Bump.
    $explicitTag = $Tag.Trim()
    if ($explicitTag) {
        $null = ConvertTo-Version $explicitTag
        & git rev-parse --verify "refs/tags/$explicitTag" *> $null
        if ($LASTEXITCODE -eq 0) { throw "Tag already exists: $explicitTag" }
    }

    & git add -A
    if ($LASTEXITCODE -ne 0) { throw 'git add failed' }

    & git diff --cached --quiet
    $hasChanges = ($LASTEXITCODE -ne 0)

    if (-not $hasChanges) {
        $headTags = Get-HeadTags
        if ($headTags.Count -gt 0) {
            Write-Host "Nothing to save: working tree is clean, HEAD is already tagged $($headTags -join ', ')."
            return
        }
        $head = & git rev-parse --verify HEAD 2>$null
        if ($LASTEXITCODE -ne 0) {
            Write-Host 'Nothing to save: no commits and no changes.'
            return
        }
        $env:VERSION_HOOK_SKIP = '1'
        try {
            if ($explicitTag) { $next = $explicitTag } else { $next = Get-NextVersion (Get-CurrentTag) $Bump }
            & git tag -a $next -m $Message
            if ($LASTEXITCODE -ne 0) { throw "Failed to create tag $next" }
        } finally {
            Remove-Item Env:VERSION_HOOK_SKIP -ErrorAction SilentlyContinue
        }
        Write-Host "No file changes; current commit tagged as $next."
        return
    }

    $env:VERSION_HOOK_SKIP = '1'
    try {
        & git commit -m $Message
        if ($LASTEXITCODE -ne 0) { throw 'git commit failed' }
        $latest = Get-CurrentTag
        if ($explicitTag) { $next = $explicitTag } else { $next = Get-NextVersion $latest $Bump }
        & git tag -a $next -m $Message
        if ($LASTEXITCODE -ne 0) { throw "Failed to create tag $next" }
    } finally {
        Remove-Item Env:VERSION_HOOK_SKIP -ErrorAction SilentlyContinue
    }
    Write-Host "Saved $next : $Message"
    & git log -1 --format='%h %s'
}

function Invoke-List {
    Assert-GitRepo
    $tags = @(& git tag --list 'v*' --sort=-v:refname)
    if ($tags.Count -eq 0) { Write-Host 'No versions yet.'; return }
    Write-Host 'Versions (newest first):'
    foreach ($t in $tags) {
        $info = & git log -1 --format='%ad|%h|%s' --date=short $t
        $parts = "$info".Split('|', 3)
        Write-Host ("  {0,-10} {1}  {2}  {3}" -f $t, $parts[0], $parts[1], $parts[2])
    }
}

function Invoke-Restore {
    Assert-GitRepo
    if (-not $Tag) { throw 'Tag is required: -Tag vX.Y.Z' }
    & git rev-parse --verify "refs/tags/$Tag" *> $null
    if ($LASTEXITCODE -ne 0) { throw "Tag not found: $Tag" }
    & git restore --source $Tag --staged --worktree -- .
    if ($LASTEXITCODE -ne 0) { throw "Failed to restore files from $Tag" }
    Write-Host "Files restored from $Tag into the working tree (not committed)."
    Write-Host "Save them as a new version: powershell -ExecutionPolicy Bypass -File tools/version.ps1 snapshot -Message ""restore: $Tag"""
    & git status --short
}

function Invoke-Backup {
    Assert-GitRepo
    $dir = Join-Path $RepoRoot 'backups'
    if (-not (Test-Path $dir)) { New-Item -ItemType Directory -Path $dir | Out-Null }
    $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
    $name = "$(& git rev-parse --abbrev-ref HEAD)".Trim()
    if ($name -eq 'HEAD') { $name = 'detached' }
    $name = ($name -replace '[^A-Za-z0-9._-]', '_')
    $file = Join-Path $dir ("{0}-{1}.bundle" -f $name, $stamp)
    & git bundle create $file --all
    if ($LASTEXITCODE -ne 0) { throw 'git bundle failed' }
    Write-Host "Backup of all branches and tags: $file"
    Write-Host "Restore with: git clone ""$file"" <folder>"
}

function Invoke-Status {
    Assert-GitRepo
    Write-Host "Repository:  $RepoRoot"
    $branch = "$(& git rev-parse --abbrev-ref HEAD)".Trim()
    $describe = & git describe --tags --always --dirty 2>$null
    $headTags = Get-HeadTags
    Write-Host "Branch:      $branch"
    Write-Host "Version:     $describe"
    if ($headTags.Count -gt 0) { Write-Host "HEAD tag:    $($headTags -join ', ')" } else { Write-Host 'HEAD tag:    (none)' }
    $remotes = @(& git remote)
    if ($remotes.Count -eq 0) { Write-Host 'Remotes:     none (local-only repository)' } else { Write-Host "Remotes:     $($remotes -join ', ')" }
    $hook = Join-Path $RepoRoot '.git\hooks\post-commit'
    if (Test-Path $hook) { Write-Host 'Hook:        installed' } else { Write-Host 'Hook:        not installed (run install-hooks)' }
    Write-Host 'Changes:'
    $st = @(& git status --short)
    if ($st.Count -eq 0) { Write-Host '  (clean)' } else { $st | ForEach-Object { Write-Host "  $_" } }
}

function Invoke-InstallHooks {
    Assert-GitRepo
    $src = Join-Path $RepoRoot 'tools\hooks\post-commit'
    if (-not (Test-Path $src)) { throw "Not found: $src" }
    $dstDir = Join-Path $RepoRoot '.git\hooks'
    if (-not (Test-Path $dstDir)) { New-Item -ItemType Directory -Path $dstDir | Out-Null }
    Copy-Item -Path $src -Destination (Join-Path $dstDir 'post-commit') -Force
    Write-Host 'Hook post-commit installed into .git/hooks/post-commit'
}

switch ($Command) {
    'snapshot' { Invoke-Snapshot }
    'list' { Invoke-List }
    'restore' { Invoke-Restore }
    'backup' { Invoke-Backup }
    'status' { Invoke-Status }
    'install-hooks' { Invoke-InstallHooks }
    'auto-tag' {
        $t = Invoke-AutoTag
        if ($t) { Write-Host "auto-tag: $t" }
    }
}
