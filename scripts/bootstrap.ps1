$ErrorActionPreference = "Stop"

Write-Host "=== LANController Installer & Updater ===" -ForegroundColor Cyan
Write-Host "Checking latest GitHub release..."

$Headers = @{ "User-Agent" = "LANController-Bootstrap" }
$Release = Invoke-RestMethod -Uri "https://api.github.com/repos/ugurhn/LANController/releases/latest" -Headers $Headers
$Asset = $Release.assets | Where-Object { $_.name -like "*_x64-setup.exe" } | Select-Object -First 1

if (-not $Asset) {
    throw "No Windows installer asset (*_x64-setup.exe) found in the latest release."
}

$InstallerPath = Join-Path $env:TEMP $Asset.name
Write-Host "Downloading $($Asset.name) ($($Release.tag_name))..."
Invoke-WebRequest -UseBasicParsing -Headers $Headers -Uri $Asset.browser_download_url -OutFile $InstallerPath

try {
    Write-Host "Launching installer..."
    Start-Process -FilePath $InstallerPath -Wait
    Write-Host "Installer finished." -ForegroundColor Green
} finally {
    Remove-Item -Path $InstallerPath -Force -ErrorAction SilentlyContinue
}
