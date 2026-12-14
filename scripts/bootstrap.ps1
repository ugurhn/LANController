$ErrorActionPreference = "Stop"
$IsTR = ((Get-UICulture).TwoLetterISOLanguageName -eq "tr")

$M = if ($IsTR) {
    @{
        Title = "=== LANController Web Kurulum ==="
        AskDir = "Kurulum klasoru (Bos birakirsaniz"
        Downloading = "GitHub uzerinden indiriliyor..."
        Installed = "Dosyalar kuruldu"
    }
} else {
    @{
        Title = "=== LANController Web Installer ==="
        AskDir = "Install directory (Leave empty for"
        Downloading = "Downloading from GitHub..."
        Installed = "Files extracted to"
    }
}

Write-Host $M.Title -ForegroundColor Magenta

$DefaultDir = Join-Path $env:LOCALAPPDATA "LANController"
$InputDir = Read-Host "$($M.AskDir): $DefaultDir)"
$TargetDir = if ([string]::IsNullOrWhiteSpace($InputDir)) { $DefaultDir } else { $InputDir.Trim('"') }

if (-not (Test-Path $TargetDir)) {
    New-Item -ItemType Directory -Path $TargetDir -Force | Out-Null
}

$TempZip = Join-Path $env:TEMP "lancontroller-main.zip"
$TempExtract = Join-Path $env:TEMP "lancontroller-extract"

Write-Host $M.Downloading -ForegroundColor Cyan
Invoke-WebRequest -UseBasicParsing -Uri "https://github.com/ugurhn/LANController/archive/refs/heads/main.zip" -OutFile $TempZip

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
