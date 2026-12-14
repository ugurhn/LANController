param(
    [switch]$Desktop,
    [switch]$StartMenu,
    [switch]$Folder
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$IsTR = ((Get-UICulture).TwoLetterISOLanguageName -eq "tr")
$Target = Join-Path $RepoRoot ".venv\Scripts\pythonw.exe"
if (-not (Test-Path $Target)) { $Target = "pythonw.exe" }
$Icon = Join-Path $RepoRoot "assets\lancontroller.ico"

$CreateAll = (-not $Desktop -and -not $StartMenu -and -not $Folder)
$Destinations = @()

if ($Desktop -or $CreateAll) {
    $Destinations += (Join-Path ([Environment]::GetFolderPath("Desktop")) "LANController.lnk")
}
if ($Folder -or $CreateAll) {
    $Destinations += (Join-Path $RepoRoot "LANController.lnk")
}

$Shell = New-Object -ComObject WScript.Shell
foreach ($Dest in $Destinations) {
    $Shortcut = $Shell.CreateShortcut($Dest)
    $Shortcut.TargetPath = $Target
    $Shortcut.Arguments = "-m server.main --qr"
    $Shortcut.WorkingDirectory = $RepoRoot
    if (Test-Path $Icon) { $Shortcut.IconLocation = $Icon }
    $Shortcut.Description = "LANController - iPhone to Opera GX & Windows Remote"
    $Shortcut.Save()
    $Prefix = if ($IsTR) { "Kisayol olusturuldu:" } else { "Shortcut created:" }
    Write-Host "$Prefix $Dest"
}

if ($StartMenu) {
    $ProgramsDir = Join-Path ([Environment]::GetFolderPath("Programs")) "LANController"
    New-Item -ItemType Directory -Path $ProgramsDir -Force | Out-Null

    $AppLink = Join-Path $ProgramsDir "LANController.lnk"
    $Sc = $Shell.CreateShortcut($AppLink)
    $Sc.TargetPath = $Target
    $Sc.Arguments = "-m server.main --qr"
    $Sc.WorkingDirectory = $RepoRoot
    if (Test-Path $Icon) { $Sc.IconLocation = $Icon }
    $Sc.Description = "LANController - iPhone to Opera GX & Windows Remote"
    $Sc.Save()

    $UninstallBat = Join-Path $RepoRoot "Uninstall.bat"
    if (Test-Path $UninstallBat) {
        $UnLink = Join-Path $ProgramsDir "Uninstall LANController.lnk"
        $UnSc = $Shell.CreateShortcut($UnLink)
        $UnSc.TargetPath = $UninstallBat
        $UnSc.WorkingDirectory = $RepoRoot
        if (Test-Path $Icon) { $UnSc.IconLocation = $Icon }
        $UnSc.Description = "Uninstall LANController"
        $UnSc.Save()
    }
    $Prefix = if ($IsTR) { "Baslat Menusu kisayollari:" } else { "Start Menu shortcuts:" }
    Write-Host "$Prefix $ProgramsDir"
}
