$ErrorActionPreference = "Stop"

$currentPrincipal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $currentPrincipal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Start-Process powershell.exe -Verb RunAs -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`""
    exit 0
}

Remove-Item (Join-Path ([Environment]::GetFolderPath("Desktop")) "LANController.lnk") -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path ([Environment]::GetFolderPath("Startup")) "LANController.lnk") -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path ([Environment]::GetFolderPath("Programs")) "LANController") -Recurse -Force -ErrorAction SilentlyContinue
Remove-NetFirewallRule -DisplayName "LANController Port 8765" -ErrorAction SilentlyContinue

Write-Host "Kisayollar, otomatik baslatma ve guvenlik duvari kurali kaldirildi." -ForegroundColor Green
