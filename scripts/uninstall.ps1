param(
    [switch]$Force
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$IsTR = ((Get-UICulture).TwoLetterISOLanguageName -eq "tr")

$M = if ($IsTR) {
    @{
        Title = "=== LANController Kaldirma Araci ==="
        Stopping = "Calisan LANController surecleri durduruluyor..."
        Cleaned = "Kisayollar, baslangic kaydi ve guvenlik duvari kurali kaldirildi."
        AskAppData = "Kayitli PIN/log verileri (%APPDATA%\LANController) silinsin mi? (E/H)"
        AppDataGone = "Kullanici PIN/log verileri silindi."
        AskDir = "Kurulum klasorunun tamami da silinsin mi? ($RepoRoot) (E/H)"
        GitGuard = "Bu klasor bir Git gelistirme deposu (.git iceriyor). Kaynak kodlari korumak icin yalnizca .venv temizlensin mi? (E/H)"
        DirGone = "Kurulum klasoru 2 saniye icinde temizlenecek..."
        Done = "Kaldirma islemi tamamlandi."
    }
} else {
    @{
        Title = "=== LANController Uninstaller ==="
        Stopping = "Stopping running LANController processes..."
        Cleaned = "Shortcuts, startup entry, and firewall rule removed."
        AskAppData = "Remove saved PIN/log data (%APPDATA%\LANController)? (Y/N)"
        AppDataGone = "User PIN/log data removed."
        AskDir = "Delete the entire install directory too? ($RepoRoot) (Y/N)"
        GitGuard = "This folder is a Git source repo (.git present). Remove only .venv and keep source files? (Y/N)"
        DirGone = "Install directory will be removed in 2 seconds..."
        Done = "Uninstall complete."
    }
}

$currentPrincipal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $currentPrincipal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    $argList = "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`""
    if ($Force) { $argList += " -Force" }
    Start-Process powershell.exe -Verb RunAs -ArgumentList $argList
    exit 0
}

Write-Host $M.Title -ForegroundColor Magenta
Write-Host $M.Stopping -ForegroundColor Cyan
Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object {
        ($_.Name -match "^python" -and $_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine -like "*server.main*") -or
        ($_.Name -match "^cloudflared" -and $_.ExecutablePath -and $_.ExecutablePath -like "*LANController*")
    } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

Remove-Item (Join-Path ([Environment]::GetFolderPath("Desktop")) "LANController.lnk") -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path $RepoRoot "LANController.lnk") -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path ([Environment]::GetFolderPath("Startup")) "LANController.lnk") -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path ([Environment]::GetFolderPath("Programs")) "LANController") -Recurse -Force -ErrorAction SilentlyContinue
Remove-NetFirewallRule -DisplayName "LANController Port" -ErrorAction SilentlyContinue
Remove-NetFirewallRule -DisplayName "LANController Port 8765" -ErrorAction SilentlyContinue

Write-Host $M.Cleaned -ForegroundColor Green

$AppDataDir = if ($env:APPDATA) { Join-Path $env:APPDATA "LANController" } else { $null }
if ($AppDataDir -and (Test-Path $AppDataDir)) {
    $removeData = $Force.IsPresent
    if (-not $Force) {
        $ans = Read-Host $M.AskAppData
        $removeData = ($ans -match "^[eEyY]")
    }
    if ($removeData) {
        Remove-Item $AppDataDir -Recurse -Force -ErrorAction SilentlyContinue
        Write-Host $M.AppDataGone -ForegroundColor Green
    }
}

$IsGitRepo = Test-Path (Join-Path $RepoRoot ".git")
if ($IsGitRepo) {
    $venvDir = Join-Path $RepoRoot ".venv"
    if (Test-Path $venvDir) {
        $cleanVenv = $Force.IsPresent
        if (-not $Force) {
            $ans = Read-Host $M.GitGuard
            $cleanVenv = ($ans -match "^[eEyY]")
        }
        if ($cleanVenv) {
            Remove-Item $venvDir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
    Write-Host $M.Done -ForegroundColor Green
} else {
    $removeDir = $Force.IsPresent
    if (-not $Force) {
        $ans = Read-Host $M.AskDir
        $removeDir = ($ans -match "^[eEyY]")
    }
    if ($removeDir) {
        Write-Host $M.DirGone -ForegroundColor Yellow
        Set-Location $env:TEMP
        Start-Process cmd.exe -WindowStyle Hidden -ArgumentList "/c timeout /t 2 /nobreak >nul & rmdir /s /q `"$RepoRoot`""
    } else {
        Write-Host $M.Done -ForegroundColor Green
    }
}
