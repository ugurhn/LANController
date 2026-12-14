$ErrorActionPreference = "Stop"
$IsTR = ((Get-UICulture).TwoLetterISOLanguageName -eq "tr")

$M = if ($IsTR) {
    @{
        Title = "=== LANController Web Kurulum & Guncelleyici ==="
        AskDir = "Kurulum klasoru (Bos birakirsaniz"
        Updating = "Mevcut kurulum bulundu — en son surum indirilip guncelleniyor..."
        Downloading = "GitHub uzerinden en son surum indiriliyor..."
        Installed = "Dosyalar kuruldu / guncellendi"
    }
} else {
    @{
        Title = "=== LANController Web Installer & Updater ==="
        AskDir = "Install directory (Leave empty for"
        Updating = "Existing installation detected — downloading latest update..."
        Downloading = "Downloading latest version from GitHub..."
        Installed = "Files extracted / updated at"
    }
}

Write-Host $M.Title -ForegroundColor Magenta

$DefaultDir = Join-Path $env:LOCALAPPDATA "LANController"
$InputDir = Read-Host "$($M.AskDir): $DefaultDir)"
$TargetDir = if ([string]::IsNullOrWhiteSpace($InputDir)) { $DefaultDir } else { $InputDir.Trim('"') }

if (Test-Path (Join-Path $TargetDir ".venv\Scripts\python.exe")) {
    Write-Host $M.Updating -ForegroundColor Yellow
}

if (-not (Test-Path $TargetDir)) {
    New-Item -ItemType Directory -Path $TargetDir -Force | Out-Null
}

$TempZip = Join-Path $env:TEMP "lancontroller-main.zip"
$TempExtract = Join-Path $env:TEMP "lancontroller-extract"
$CacheBust = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()

Write-Host $M.Downloading -ForegroundColor Cyan
Invoke-WebRequest -UseBasicParsing -Headers @{ "Cache-Control" = "no-cache" } -Uri "https://github.com/ugurhn/LANController/archive/refs/heads/main.zip?t=$CacheBust" -OutFile $TempZip

if (Test-Path $TempExtract) { Remove-Item $TempExtract -Recurse -Force }
Expand-Archive -Path $TempZip -DestinationPath $TempExtract -Force

$ExtractedRoot = Join-Path $TempExtract "LANController-main"
Get-ChildItem -Path $ExtractedRoot -Force | ForEach-Object {
    Copy-Item -Path $_.FullName -Destination $TargetDir -Recurse -Force
}

Remove-Item $TempZip -Force -ErrorAction SilentlyContinue
Remove-Item $TempExtract -Recurse -Force -ErrorAction SilentlyContinue

Write-Host "$($M.Installed): $TargetDir" -ForegroundColor Green
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $TargetDir "scripts\install.ps1") -SkipDirPrompt -ForceRebuild
