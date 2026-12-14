$ErrorActionPreference = "Stop"
$IsTR = ((Get-UICulture).TwoLetterISOLanguageName -eq "tr")

$currentPrincipal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $currentPrincipal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Start-Process powershell.exe -Verb RunAs -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`""
    exit 0
}

Remove-Item (Join-Path ([Environment]::GetFolderPath("Desktop")) "LANController.lnk") -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path ([Environment]::GetFolderPath("Startup")) "LANController.lnk") -Force -ErrorAction SilentlyContinue
Remove-Item (Join-Path ([Environment]::GetFolderPath("Programs")) "LANController") -Recurse -Force -ErrorAction SilentlyContinue
Remove-NetFirewallRule -DisplayName "LANController Port 8765" -ErrorAction SilentlyContinue

if ($IsTR) {
    Write-Host "Kisayollar, otomatik baslatma ve guvenlik duvari kurali kaldirildi." -ForegroundColor Green
} else {
    Write-Host "Shortcuts, startup entry, and firewall rule removed." -ForegroundColor Green
}
