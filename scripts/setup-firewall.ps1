param([int]$Port = 8765)
New-NetFirewallRule -DisplayName "LANController Port $Port" -Direction Inbound -Protocol TCP -LocalPort $Port -Action Allow -Profile Private -ErrorAction SilentlyContinue
Write-Host "Firewall rule ensured for TCP port $Port (Private profile)."
