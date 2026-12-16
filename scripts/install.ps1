param(
    [switch]$AutoStart,
    [switch]$NoPrompt,
    [switch]$SkipDirPrompt,
    [switch]$ForceRebuild
)

$ErrorActionPreference = "Continue"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$IsTR = ((Get-UICulture).TwoLetterISOLanguageName -eq "tr")

$M = if ($IsTR) {
    @{
        Elevate = "Yonetici izni isteniyor..."
        Title = "=== LANController Kurulum Sihirbazi ==="
        AskDir = "[1/6] Nereye kurulsun? (Bos birakirsaniz"
        Copying = "Dosyalar hedef klasore kopyalaniyor"
        NoPython = "HATA: Python 3.12+ bulunamadi. Lutfen python.org uzerinden yukleyin."
        StopOld = "[0/6] Eski LANController surecleri kapatiliyor..."
        VenvCreate = "[2/6] Python sanal ortami (.venv) olusturuluyor..."
        PipInstall = "[2/6] Python bagimliliklari yukleniyor..."
        PipFail = "HATA: Python paketleri yuklenemedi. Internet baglantisini veya requirements.txt'yi kontrol edin."
        LaunchFail = "UYARI: Sunucu yanit vermedi. Detay: %APPDATA%\LANController\server.log"
        BuildExt = "[3/6] Opera GX eklentisi derleniyor..."
        BuildWeb = "[3/6] iPhone PWA arayuzu derleniyor..."
        NoNpm = "[3/6] UYARI: Node.js/npm bulunamadi; extension/dist ve server/static derlenemedi."
        AskFw = "[4/6] Yerel ag (Port 8765) guvenlik duvari izni eklensin mi? (E/H, varsayilan E)"
        FwOk = "Firewall kurali eklendi."
        AskDesk = "[5/6] Masaustu simgesi olusturulsun mu? (E/H, varsayilan E)"
        AskStartMenu = "[5/6] Baslat Menusu kisayolu eklensin mi? (E/H, varsayilan E)"
        AskAutoStart = "[6/6] Sistem acilinca LANController arka planda otomatik baslatilsin mi? (E/H)"
        AutoStartOk = "Otomatik baslatma aktif edildi."
        AskCloudflare = "[Opsiyonel] CGNAT/mobil veri uzerinden erisim icin Cloudflare Tunnel kurulsun mu? (E/H, varsayilan H)"
        DownloadingCf = "cloudflared indiriliyor..."
        CfReady = "Cloudflare Tunnel hazir! Sag tik menuden URL'yi kopyalayabilirsiniz."
        CfFail = "UYARI: cloudflared indirilemedi; daha sonra sag tik menuden deneyebilirsiniz."
        UpdateKeeping = "Mevcut kisayol, firewall ve baslangic ayarlariniz korunuyor..."
        Done = "Kurulum tamamlandi!"
        ExtBoxTitle = "=== SON ADIM: TARAYICI EKLENTISINI YUKLEME (10 SN) ==="
        ExtStep1 = "1. Acilan Opera GX'te sag ustten 'Gelistirici Modu'nu acin."
        ExtStep2 = "2. Sol ustten 'Paketlenmemis oge yukle' butonuna basin."
        ExtStep3 = "3. Panoya kopyalanan yolu Ctrl+V ile yapistirip 'Klasor Sec' deyin:"
        StartingServer = "LANController baslatiliyor..."
        ServerReady = "Sunucu hazir! QR ve Opera eklenti kurulum sekmeleri tarayicida aciliyor..."
        AskLaunch = "Simdi LANController'i baslatip QR ve eklenti kurulumunu acalim mi? (E/H, varsayilan E)"
        PressEnter = "Devam etmek icin Enter'a basin..."
        GuideTitle = "Opera GX Eklenti Kurulumu (3 Adım)"
        GuideSteps = @(
            "Diğer sekmedeki <code>opera://extensions</code> sayfasına geçin ve sağ üstten <b>Geliştirici Modu (Developer Mode)</b> anahtarını açın.",
            "Sol üstten <b>Paketlenmemiş öğe yükle (Load unpacked)</b> butonuna tıklayın.",
            "Klasör penceresinde adres çubuğuna <b>Ctrl + V</b> ile aşağıdaki yolu yapıştırıp <b>Klasör Seç</b> deyin."
        )
        GuideCopy = "Yolu Kopyala"
        GuideCopied = "Kopyalandı!"
        GuideSelected = "Seçildi — Ctrl+C basın"
    }
} else {
    @{
        Elevate = "Requesting Administrator privileges..."
        Title = "=== LANController Setup Wizard ==="
        AskDir = "[1/6] Install location? (Leave empty for"
        Copying = "Copying files to target directory"
        NoPython = "ERROR: Python 3.12+ not found. Please install it from python.org."
        StopOld = "[0/6] Stopping any running LANController instance..."
        VenvCreate = "[2/6] Creating Python virtual environment (.venv)..."
        PipInstall = "[2/6] Installing Python dependencies..."
        PipFail = "ERROR: Failed to install Python dependencies. Check network and retry."
        LaunchFail = "WARNING: Server did not respond on port 8765. Check %APPDATA%\LANController\server.log"
        BuildExt = "[3/6] Building Opera GX extension..."
        BuildWeb = "[3/6] Building iPhone PWA interface..."
        NoNpm = "[3/6] WARNING: Node.js/npm not found; skipped building extension/dist and server/static."
        AskFw = "[4/6] Add Windows Firewall allow rule for TCP port 8765? (Y/N, default Y)"
        FwOk = "Firewall rule ensured."
        AskDesk = "[5/6] Create Desktop shortcut? (Y/N, default Y)"
        AskStartMenu = "[5/6] Create Start Menu shortcut? (Y/N, default Y)"
        AskAutoStart = "[6/6] Auto-start LANController in background when Windows boots? (Y/N)"
        AutoStartOk = "Startup auto-launch enabled."
        AskCloudflare = "[Optional] Install Cloudflare Tunnel (cloudflared) for remote CGNAT/4G access? (Y/N, default N)"
        DownloadingCf = "Downloading cloudflared..."
        CfReady = "Cloudflare Tunnel enabled! Copy its URL anytime from the system tray menu."
        CfFail = "WARNING: Failed to download cloudflared; you can retry later from the system tray."
        UpdateKeeping = "Preserving existing shortcuts, firewall, and startup preferences..."
        Done = "Installation complete!"
        ExtBoxTitle = "=== FINAL STEP: LOAD BROWSER EXTENSION (10 SEC) ==="
        ExtStep1 = "1. In Opera GX, turn ON 'Developer mode' (top right)."
        ExtStep2 = "2. Click 'Load unpacked' (top left)."
        ExtStep3 = "3. Paste the copied path with Ctrl+V and click 'Select Folder':"
        StartingServer = "Starting LANController..."
        ServerReady = "Server ready! Opening QR & Opera extension tabs in your browser..."
        AskLaunch = "Start LANController now and open the QR pairing & extension guide? (Y/N, default Y)"
        PressEnter = "Press Enter to finish..."
        GuideTitle = "Opera GX Extension Setup (3 Steps)"
        GuideSteps = @(
            "Switch to the <code>opera://extensions</code> tab and turn ON <b>Developer mode</b> (top right).",
            "Click <b>Load unpacked</b> (top left).",
            "Paste the copied folder path below with <b>Ctrl + V</b> and click <b>Select Folder</b>."
        )
        GuideCopy = "Copy Path"
        GuideCopied = "Copied!"
        GuideSelected = "Selected — Press Ctrl+C"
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
Write-Host $M.StopOld -ForegroundColor Cyan
Get-CimInstance Win32_Process -ErrorAction SilentlyContinue |
    Where-Object {
        ($_.Name -match "^python" -and $_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine -like "*server.main*") -or
        ($_.Name -match "^cloudflared" -and $_.ExecutablePath -and $_.ExecutablePath -like "*LANController*")
    } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Milliseconds 600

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

$VenvDir = Join-Path $InstallDir ".venv"
$VenvPy = Join-Path $VenvDir "Scripts\python.exe"
$VenvHealthy = $false
if (Test-Path $VenvPy) {
    $null = & $VenvPy -c "import uvicorn, fastapi, pystray, pycaw, mss, pyaudiowpatch, numpy, simplejpeg, dxcam" 2>&1
    if ($LASTEXITCODE -eq 0) { $VenvHealthy = $true }
}

if (-not $VenvHealthy) {
    $CanReuseVenv = $false
    if (Test-Path $VenvPy) {
        $null = & $VenvPy -m pip --version 2>&1
        if ($LASTEXITCODE -eq 0) { $CanReuseVenv = $true }
    }
    if (-not $CanReuseVenv) {
        if (Test-Path $VenvDir) {
            Remove-Item $VenvDir -Recurse -Force -ErrorAction SilentlyContinue
        }
        Write-Host $M.VenvCreate
        python -m venv $VenvDir
        if ($LASTEXITCODE -ne 0) {
            Write-Host $M.PipFail -ForegroundColor Red
            Read-Host $M.PressEnter | Out-Null
            exit 1
        }
    }
    Write-Host $M.PipInstall
    & $VenvPy -m pip install -r (Join-Path $InstallDir "server\requirements.txt")
    if ($LASTEXITCODE -ne 0) {
        Write-Host $M.PipFail -ForegroundColor Red
        Read-Host $M.PressEnter | Out-Null
        exit 1
    }
    & $VenvPy -c "import uvicorn, fastapi, pystray, pycaw, mss, pyaudiowpatch, numpy, simplejpeg, dxcam"
    if ($LASTEXITCODE -ne 0) {
        Write-Host $M.PipFail -ForegroundColor Red
        Read-Host $M.PressEnter | Out-Null
        exit 1
    }
}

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

$IsUpgrade = (Test-Path (Join-Path $InstallDir ".venv\Scripts\python.exe"))
$DeskLink = Join-Path ([Environment]::GetFolderPath("Desktop")) "LANController.lnk"
$StartMenuDir = Join-Path ([Environment]::GetFolderPath("StartMenu")) "Programs\LANController"
$StartupLink = Join-Path ([Environment]::GetFolderPath("Startup")) "LANController.lnk"

$AddFirewall = $true
$AddDesktop = $true
$AddStartMenu = $true
$ShouldAutoStart = $AutoStart.IsPresent

if ($IsUpgrade -and -not $NoPrompt) {
    Write-Host $M.UpdateKeeping -ForegroundColor Cyan
    $AddDesktop = (Test-Path $DeskLink)
    $AddStartMenu = (Test-Path $StartMenuDir)
    $ShouldAutoStart = $ShouldAutoStart -or (Test-Path $StartupLink)
    $AddFirewall = -not [bool](Get-NetFirewallRule -DisplayName "LANController Port 8765" -ErrorAction SilentlyContinue)
} elseif (-not $NoPrompt) {
    $fwAns = Read-Host $M.AskFw
    if ($fwAns -match "^[hHnN]") { $AddFirewall = $false }
    $deskAns = Read-Host $M.AskDesk
    if ($deskAns -match "^[hHnN]") { $AddDesktop = $false }
    $smAns = Read-Host $M.AskStartMenu
    if ($smAns -match "^[hHnN]") { $AddStartMenu = $false }
    if (-not $AutoStart) {
        $ans = Read-Host $M.AskAutoStart
        $ShouldAutoStart = ($ans -match "^[eEyY]")
    }
}

if ($AddFirewall) {
    Remove-NetFirewallRule -DisplayName "LANController Port" -ErrorAction SilentlyContinue
    Remove-NetFirewallRule -DisplayName "LANController Port 8765" -ErrorAction SilentlyContinue
    New-NetFirewallRule -DisplayName "LANController Port 8765" -Direction Inbound -Protocol TCP -LocalPort 8765 -Action Allow -Profile Private | Out-Null
    Write-Host $M.FwOk -ForegroundColor Green
}

$scArgs = @{ Folder = $true }
if ($AddDesktop) { $scArgs.Desktop = $true }
if ($AddStartMenu) { $scArgs.StartMenu = $true }
& (Join-Path $InstallDir "scripts\create-shortcut.ps1") @scArgs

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

$CfBin = Join-Path $InstallDir "bin\cloudflared.exe"
if (-not $NoPrompt -and -not (Test-Path $CfBin)) {
    $cfAns = Read-Host $M.AskCloudflare
    if ($cfAns -match "^[eEyY]") {
        Write-Host $M.DownloadingCf -ForegroundColor Cyan
        try {
            New-Item -ItemType Directory -Path (Split-Path $CfBin) -Force | Out-Null
            Invoke-WebRequest -UseBasicParsing -Uri "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe" -OutFile $CfBin
            & $VenvPy -c "from server.config import load_or_create_config, set_tunnel_enabled; cfg=load_or_create_config(); set_tunnel_enabled(cfg, True)"
            Write-Host $M.CfReady -ForegroundColor Green
        } catch {
            Write-Host $M.CfFail -ForegroundColor Yellow
        }
    }
}

$OperaGxExe = Join-Path $env:LOCALAPPDATA "Programs\Opera GX\opera.exe"
$OperaExe = Join-Path $env:LOCALAPPDATA "Programs\Opera\opera.exe"
$TargetBrowser = if (Test-Path $OperaGxExe) { $OperaGxExe } elseif (Test-Path $OperaExe) { $OperaExe } else { $null }

function Open-UrlNonElevated {
    param([string]$Url, [string]$BrowserExe)
    $progId = (Get-ItemProperty "HKCU:\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\http\UserChoice" -ErrorAction SilentlyContinue).ProgId
    $operaRunning = Get-Process -Name "opera" -ErrorAction SilentlyContinue
    if ($progId -match "Opera") {
        Start-Process "explorer.exe" -ArgumentList $Url
    } elseif ($BrowserExe -and $operaRunning) {
        Start-Process -FilePath $BrowserExe -ArgumentList $Url
    } else {
        Start-Process "explorer.exe" -ArgumentList $Url
    }
}

$ExtDist = Join-Path $InstallDir "extension\dist"
$HasExt = Test-Path $ExtDist
if ($HasExt) {
    Set-Clipboard -Value $ExtDist
    Write-Host ""
    Write-Host "$($M.Done) ($InstallDir)" -ForegroundColor Green
    Write-Host ""
    Write-Host $M.ExtBoxTitle -ForegroundColor Yellow
    Write-Host $M.ExtStep1
    Write-Host $M.ExtStep2
    Write-Host $M.ExtStep3
    Write-Host "  $ExtDist" -ForegroundColor Cyan
    Write-Host ""
}

function Test-LocalPortFast {
    param([int]$Port = 8765, [int]$TimeoutMs = 150)
    $tcp = New-Object System.Net.Sockets.TcpClient
    try {
        $ar = $tcp.BeginConnect("127.0.0.1", $Port, $null, $null)
        $ok = $ar.AsyncWaitHandle.WaitOne($TimeoutMs, $false)
        if ($ok -and $tcp.Connected) {
            $tcp.EndConnect($ar) | Out-Null
            return $true
        }
        return $false
    } catch {
        return $false
    } finally {
        $tcp.Dispose()
    }
}

if (-not $NoPrompt) {
    $startNow = Read-Host $M.AskLaunch
    $started = $false
    if ([string]::IsNullOrWhiteSpace($startNow) -or $startNow -match "^[eEyY]") {
        Write-Host $M.StartingServer -ForegroundColor Cyan -NoNewline
        $launchFlag = if ($HasExt) { "-m server.main --setup" } else { "-m server.main --qr" }
        Start-Process -FilePath (Join-Path $InstallDir ".venv\Scripts\pythonw.exe") -ArgumentList $launchFlag -WorkingDirectory $InstallDir
        for ($i = 0; $i -lt 30; $i++) {
            if (Test-LocalPortFast -Port 8765 -TimeoutMs 150) { $started = $true; break }
            Write-Host "." -NoNewline -ForegroundColor DarkGray
            Start-Sleep -Milliseconds 150
        }
        Write-Host ""
        if (-not $started) {
            Write-Host $M.LaunchFail -ForegroundColor Red
        } else {
            Write-Host $M.ServerReady -ForegroundColor Green
        }
    } elseif ($HasExt) {
        $htmlLang = if ($IsTR) { "tr" } else { "en" }
        $stepsHtml = ($M.GuideSteps | ForEach-Object { "<li>$_</li>" }) -join ""
        $escapedExt = [System.Net.WebUtility]::HtmlEncode($ExtDist)
        $guideHtml = @"
<!doctype html><html lang="$htmlLang"><head><meta charset="utf-8"><title>$($M.GuideTitle)</title>
<style>body{background:#000;color:#f8fafc;font-family:Inter,system-ui,sans-serif;max-width:680px;margin:48px auto;padding:24px;line-height:1.6}
.card{background:#0c0c0d;border:1px solid #27272a;border-radius:16px;padding:24px}h1{color:#e11d48;margin-top:0}
ol{padding-left:20px}li{margin:14px 0}
.path-box{display:flex;gap:10px;align-items:center;background:#181818;padding:10px 12px;border-radius:12px;margin-top:16px}
.path-box input{flex:1;background:transparent;border:none;outline:none;color:#fb7185;font-family:monospace;font-size:13px;min-width:0}
button{background:#e11d48;color:#fff;border:none;padding:10px 16px;border-radius:10px;cursor:pointer;font-weight:600}</style></head>
<body><div class="card"><h1>$($M.GuideTitle)</h1><ol>$stepsHtml</ol>
<div class="path-box"><input id="p" type="text" readonly value="$escapedExt" onclick="this.select()">
<button id="copyBtn" onclick="copyPath()">$($M.GuideCopy)</button></div>
<script>async function copyPath(){var p=document.getElementById('p'),b=document.getElementById('copyBtn');p.focus();p.select();try{var r=await fetch('http://127.0.0.1:8765/api/extension/copy-path',{method:'POST'});if(r.ok){b.textContent='$($M.GuideCopied)';return;}}catch(e){}b.textContent='$($M.GuideSelected)';}</script>
</div></body></html>
"@
        $GuideFile = Join-Path $env:TEMP "lancontroller-ext-guide.html"
        Set-Content -Path $GuideFile -Value $guideHtml -Encoding UTF8
        Open-UrlNonElevated -Url ([System.Uri]$GuideFile).AbsoluteUri -BrowserExe $TargetBrowser
    }
    Read-Host $M.PressEnter | Out-Null
}
