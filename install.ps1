param(
    [string]$HomeDir = $(if ($env:HERDR_APP_HOME) { $env:HERDR_APP_HOME } else { Join-Path $env:USERPROFILE ".config\herdr-app" }),
    [switch]$Uninstall
)

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path

$Mods = @(
    "neonglass-chrome",
    "neonglass-sidebar",
    "neonglass-tabs",
    "neonglass-pane",
    "neonglass-status",
    "neonglass-studio"
)

if ($Uninstall) {
    foreach ($rel in @("layouts\neon-glass.json", "layouts\neon-glass.svg", "themes\neon-glass.json")) {
        $target = Join-Path $HomeDir $rel
        if (Test-Path -LiteralPath $target) {
            Remove-Item -LiteralPath $target -Force
        }
    }
    foreach ($mod in $Mods) {
        $modDir = Join-Path $HomeDir "mods\$mod"
        if (Test-Path -LiteralPath $modDir) {
            Remove-Item -LiteralPath $modDir -Recurse -Force
        }
    }
    Write-Host "Removed herdr-neon-glass from $HomeDir."
    Write-Host "Custom wallpapers in $(Join-Path $HomeDir 'backgrounds') were kept."
    exit 0
}

foreach ($sub in @("layouts", "themes", "mods")) {
    New-Item -ItemType Directory -Force -Path (Join-Path $HomeDir $sub) | Out-Null
}

Copy-Item -LiteralPath (Join-Path $ScriptDir "layouts\neon-glass.json") -Destination (Join-Path $HomeDir "layouts\neon-glass.json") -Force
Copy-Item -LiteralPath (Join-Path $ScriptDir "layouts\neon-glass.svg") -Destination (Join-Path $HomeDir "layouts\neon-glass.svg") -Force
Copy-Item -LiteralPath (Join-Path $ScriptDir "themes\neon-glass.json") -Destination (Join-Path $HomeDir "themes\neon-glass.json") -Force

foreach ($mod in $Mods) {
    $dst = Join-Path $HomeDir "mods\$mod"
    if (Test-Path -LiteralPath $dst) {
        Remove-Item -LiteralPath $dst -Recurse -Force
    }
    Copy-Item -LiteralPath (Join-Path $ScriptDir "mods\$mod") -Destination $dst -Recurse -Force
}

$herdrBin = Get-Command "herdr-app" -ErrorAction SilentlyContinue
if (-not $herdrBin) {
    $fallback = Join-Path $env:LOCALAPPDATA "Programs\herdr-app\herdr-app.exe"
    if (Test-Path -LiteralPath $fallback) {
        $herdrBin = $fallback
    }
}
if ($herdrBin) {
    $exe = if ($herdrBin -is [string]) { $herdrBin } else { $herdrBin.Source }
    foreach ($mod in $Mods) {
        & $exe check (Join-Path $HomeDir "mods\$mod")
        if ($LASTEXITCODE -ne 0) {
            throw "herdr-app check failed for $mod"
        }
    }
}

Write-Host "Installed herdr-neon-glass into $HomeDir."
Write-Host "Switch layout in Herdr: Settings -> Layouts -> neon-glass (or press Ctrl+Shift+L)."
