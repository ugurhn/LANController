param(
    [int]$Port = 8765,
    [ValidateSet("Private", "Domain", "Public", "Any")]
    [string]$Profile = "Private"
)

$ErrorActionPreference = "Stop"
$RuleName = "LANController Port $Port"

if (-not (Get-NetFirewallRule -DisplayName $RuleName -ErrorAction SilentlyContinue)) {
    New-NetFirewallRule -DisplayName $RuleName -Direction Inbound -Protocol TCP -LocalPort $Port -Action Allow -Profile $Profile | Out-Null
    Write-Host "Firewall rule created for TCP port $Port (Profile: $Profile)."
} else {
    Write-Host "Firewall rule already exists for TCP port $Port."
}
