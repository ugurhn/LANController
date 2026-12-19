$ErrorActionPreference = "Stop"
$IsTR = ((Get-UICulture).TwoLetterISOLanguageName -eq "tr")

$M = if ($IsTR) {
    @{
        Title = "=== LANController Kurulum ve Guncelleyici ==="
        Query = "En son surum kontrol ediliyor..."
        NoAsset = "Son surumde Windows kurulum dosyasi (*_x64-setup.exe) bulunamadi."
        Downloading = "Indiriliyor:"
        Launching = "Kurulum sihirbazi baslatiliyor..."
        Done = "Kurulum islemi tamamlandi."
    }
} else {
    @{
        Title = "=== LANController Installer & Updater ==="
        Query = "Checking latest GitHub release..."
        NoAsset = "No Windows installer asset (*_x64-setup.exe) found in the latest release."
        Downloading = "Downloading:"
        Launching = "Launching installer..."
        Done = "Installer finished."
    }
}

Write-Host $M.Title -ForegroundColor Cyan
Write-Host $M.Query

$Headers = @{ "User-Agent" = "LANController-Bootstrap" }
$Release = Invoke-RestMethod -Uri "https://api.github.com/repos/ugurhn/LANController/releases/latest" -Headers $Headers
$Asset = $Release.assets | Where-Object { $_.name -like "*_x64-setup.exe" } | Select-Object -First 1

if (-not $Asset) {
    throw $M.NoAsset
}

$InstallerPath = Join-Path $env:TEMP $Asset.name
Write-Host "$($M.Downloading) $($Asset.name) ($($Release.tag_name))"
Invoke-WebRequest -UseBasicParsing -Headers $Headers -Uri $Asset.browser_download_url -OutFile $InstallerPath

try {
    Write-Host $M.Launching
    Start-Process -FilePath $InstallerPath -Wait
    Write-Host $M.Done -ForegroundColor Green
} finally {
    Remove-Item -Path $InstallerPath -Force -ErrorAction SilentlyContinue
}
