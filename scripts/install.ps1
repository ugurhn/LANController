param(
    [switch]$AutoStart,
    [switch]$NoPrompt,
    [switch]$SkipDirPrompt,
    [switch]$ForceRebuild
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$IsTR = ((Get-UICulture).TwoLetterISOLanguageName -eq "tr")

$M = if ($IsTR) {
    @{
        Elevate = "Yonetici izni isteniyor..."
        Title = "=== LANController Kurulum Sihirbazi ==="
        AskDir = "[1/6] Nereye kurulsun? (Bos birakirsaniz"
        Copying = "Dosyalar hedef klasore kopyalaniyor"
        NoPython = "HATA: Python 3.12+ bulunamadi. Lutfen python.org uzerinden yukleyin."
        VenvCreate = "[2/6] Python sanal ortami (.venv) olusturuluyor..."
        PipInstall = "[2/6] Python bagimliliklari yukleniyor..."
        BuildExt = "[3/6] Opera GX eklentisi derleniyor..."
        BuildWeb = "[3/6] iPhone PWA arayuzu derleniyor..."
        NoNpm = "[3/6] UYARI: Node.js/npm bulunamadi; extension/dist ve server/static derlenemedi."
        AskFw = "[4/6] Yerel ag (Port 8765) guvenlik duvari izni eklensin mi? (E/H, varsayilan E)"
        FwOk = "Firewall kurali eklendi."
        AskDesk = "[5/6] Masaustu simgesi olusturulsun mu? (E/H, varsayilan E)"
        AskStartMenu = "[5/6] Baslat Menusu kisayolu eklensin mi? (E/H, varsayilan E)"
        AskAutoStart = "[6/6] Sistem acilinca LANController arka planda otomatik baslatilsin mi? (E/H)"
        AutoStartOk = "Otomatik baslatma aktif edildi."
        Done = "Kurulum tamamlandi!"
        ExtClip = "Opera GX eklenti klasoru panoya kopyalandi:"
        ExtHint = "Opera GX -> opera://extensions -> Gelistirici Modu -> Paketlenmemis oge yukle"
        AskLaunch = "Simdi LANController'i baslatip iPhone QR ekranini acalim mi? (E/H)"
    }
} else {
    @{
        Elevate = "Requesting Administrator privileges..."
        Title = "=== LANController Setup Wizard ==="
        AskDir = "[1/6] Install location? (Leave empty for"
        Copying = "Copying files to target directory"
        NoPython = "ERROR: Python 3.12+ not found. Please install it from python.org."
        VenvCreate = "[2/6] Creating Python virtual environment (.venv)..."
        PipInstall = "[2/6] Installing Python dependencies..."
        BuildExt = "[3/6] Building Opera GX extension..."
        BuildWeb = "[3/6] Building iPhone PWA interface..."
        NoNpm = "[3/6] WARNING: Node.js/npm not found; skipped building extension/dist and server/static."
        AskFw = "[4/6] Add Windows Firewall allow rule for TCP port 8765? (Y/N, default Y)"
        FwOk = "Firewall rule ensured."
        AskDesk = "[5/6] Create Desktop shortcut? (Y/N, default Y)"
        AskStartMenu = "[5/6] Create Start Menu shortcut? (Y/N, default Y)"
        AskAutoStart = "[6/6] Auto-start LANController in background when Windows boots? (Y/N)"
        AutoStartOk = "Startup auto-launch enabled."
        Done = "Installation complete!"
        ExtClip = "Browser extension folder copied to clipboard:"
        ExtHint = "Opera GX -> opera://extensions -> Developer Mode -> Load unpacked"
        AskLaunch = "Start LANController now and open the iPhone QR pairing screen? (Y/N)"
    }
}

# Self-elevate as Administrator if not already running elevated
$currentPrincipal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $currentPrincipal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host $M.Elevate -ForegroundColor Cyan
    $argList = "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`""
    if ($AutoStart) { $argList += " -AutoStart" }
    if ($NoPrompt) { $argList += " -NoPrompt" }
    if ($SkipDirPrompt) { $argList += " -SkipDirPrompt" }
    if ($ForceRebuild) { $argList += " -ForceRebuild" }
    Start-Process powershell.exe -Verb RunAs -ArgumentList $argList
    exit 0
}

Write-Host $M.Title -ForegroundColor Magenta

$InDownloadsOrTemp = ($RepoRoot -match "\\Downloads\\|\\Temp\\")
$SuggestedDir = if ($InDownloadsOrTemp) { Join-Path $env:LOCALAPPDATA "LANController" } else { $RepoRoot }

$InstallDir = $SuggestedDir
if (-not $NoPrompt -and -not $SkipDirPrompt) {
    $DirInput = Read-Host "$($M.AskDir): $SuggestedDir)"
    if (-not [string]::IsNullOrWhiteSpace($DirInput)) {
        $InstallDir = $DirInput.Trim('"')
    }
}

if ($InstallDir -ne $RepoRoot) {
    Write-Host "$($M.Copying): $InstallDir" -ForegroundColor Cyan
    New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
    $Exclude = @(".venv", "node_modules", ".git", ".pytest_cache")
    Get-ChildItem -Path $RepoRoot -Force | Where-Object { $Exclude -notcontains $_.Name } | ForEach-Object {
        Copy-Item -Path $_.FullName -Destination $InstallDir -Recurse -Force
    }
}

Set-Location $InstallDir

if (-not (Get-Command python -ErrorAction SilentlyContinue)) {
    Write-Host $M.NoPython -ForegroundColor Red
    exit 1
}

$VenvPy = Join-Path $InstallDir ".venv\Scripts\python.exe"
if (-not (Test-Path $VenvPy)) {
    Write-Host $M.VenvCreate
    python -m venv (Join-Path $InstallDir ".venv")
}
Write-Host $M.PipInstall
& $VenvPy -m pip install -q -r (Join-Path $InstallDir "server\requirements.txt")

if (Get-Command npm -ErrorAction SilentlyContinue) {
    if ($ForceRebuild -or -not (Test-Path (Join-Path $InstallDir "extension\dist\manifest.json"))) {
        Write-Host $M.BuildExt
        Push-Location (Join-Path $InstallDir "extension")
        npm install --silent
        npm run build
        Pop-Location
    }
    if ($ForceRebuild -or -not (Test-Path (Join-Path $InstallDir "server\static\index.html"))) {
        Write-Host $M.BuildWeb
        Push-Location (Join-Path $InstallDir "web")
        npm install --silent
        npm run build
        Pop-Location
    }
} else {
    Write-Host $M.NoNpm -ForegroundColor Yellow
}

$AddFirewall = $true
if (-not $NoPrompt) {
    $fwAns = Read-Host $M.AskFw
    if ($fwAns -match "^[hHnN]") { $AddFirewall = $false }
}
if ($AddFirewall) {
    Remove-NetFirewallRule -DisplayName "LANController Port" -ErrorAction SilentlyContinue
    Remove-NetFirewallRule -DisplayName "LANController Port 8765" -ErrorAction SilentlyContinue
    New-NetFirewallRule -DisplayName "LANController Port 8765" -Direction Inbound -Protocol TCP -LocalPort 8765 -Action Allow -Profile Private | Out-Null
    Write-Host $M.FwOk -ForegroundColor Green
}

$AddDesktop = $true
$AddStartMenu = $true
if (-not $NoPrompt) {
    $deskAns = Read-Host $M.AskDesk
    if ($deskAns -match "^[hHnN]") { $AddDesktop = $false }
    $smAns = Read-Host $M.AskStartMenu
    if ($smAns -match "^[hHnN]") { $AddStartMenu = $false }
}

$scArgs = @{ Folder = $true }
if ($AddDesktop) { $scArgs.Desktop = $true }
if ($AddStartMenu) { $scArgs.StartMenu = $true }
& (Join-Path $InstallDir "scripts\create-shortcut.ps1") @scArgs

$StartupLink = Join-Path ([Environment]::GetFolderPath("Startup")) "LANController.lnk"
$ShouldAutoStart = $AutoStart.IsPresent
if (-not $NoPrompt -and -not $AutoStart) {
    $ans = Read-Host $M.AskAutoStart
    $ShouldAutoStart = ($ans -match "^[eEyY]")
}

if ($ShouldAutoStart) {
    $Pyw = Join-Path $InstallDir ".venv\Scripts\pythonw.exe"
    $Icon = Join-Path $InstallDir "assets\lancontroller.ico"
    $Shell = New-Object -ComObject WScript.Shell
    $Sc = $Shell.CreateShortcut($StartupLink)
    $Sc.TargetPath = $Pyw
    $Sc.Arguments = "-m server.main"
    $Sc.WorkingDirectory = $InstallDir
    if (Test-Path $Icon) { $Sc.IconLocation = $Icon }
    $Sc.Description = "LANController Auto-Start"
    $Sc.Save()
    Write-Host $M.AutoStartOk -ForegroundColor Green
} else {
    Remove-Item $StartupLink -Force -ErrorAction SilentlyContinue
}

$ExtDist = Join-Path $InstallDir "extension\dist"
if (Test-Path $ExtDist) {
    Set-Clipboard -Value $ExtDist
    Write-Host ""
    Write-Host "$($M.Done) ($InstallDir)" -ForegroundColor Green
    Write-Host $M.ExtClip -ForegroundColor Cyan
    Write-Host "  $ExtDist"
    Write-Host $M.ExtHint
    $OperaGxExe = Join-Path $env:LOCALAPPDATA "Programs\Opera GX\opera.exe"
    $OperaExe = Join-Path $env:LOCALAPPDATA "Programs\Opera\opera.exe"
    $TargetBrowser = if (Test-Path $OperaGxExe) { $OperaGxExe } elseif (Test-Path $OperaExe) { $OperaExe } else { $null }
    if ($TargetBrowser -and -not $NoPrompt) {
        Start-Process -FilePath $TargetBrowser -ArgumentList "opera://extensions"
    }
}

if (-not $NoPrompt) {
    $startNow = Read-Host $M.AskLaunch
    if ($startNow -match "^[eEyY]") {
        Start-Process -FilePath (Join-Path $InstallDir ".venv\Scripts\pythonw.exe") -ArgumentList "-m server.main --qr" -WorkingDirectory $InstallDir
    }
}
