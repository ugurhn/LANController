$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$Target = Join-Path $RepoRoot ".venv\Scripts\pythonw.exe"
if (-not (Test-Path $Target)) { $Target = "pythonw.exe" }
$Icon = Join-Path $RepoRoot "assets\lancontroller.ico"
$Desktop = [Environment]::GetFolderPath("Desktop")

$Shell = New-Object -ComObject WScript.Shell
foreach ($Dest in @(
    (Join-Path $Desktop "LANController.lnk"),
    (Join-Path $RepoRoot "LANController.lnk")
)) {
    $Shortcut = $Shell.CreateShortcut($Dest)
    $Shortcut.TargetPath = $Target
    $Shortcut.Arguments = "-m server.main"
    $Shortcut.WorkingDirectory = $RepoRoot
    if (Test-Path $Icon) { $Shortcut.IconLocation = $Icon }
    $Shortcut.Description = "LANController - iPhone to Opera GX & Windows Remote"
    $Shortcut.Save()
    Write-Host "Shortcut created: $Dest"
}
