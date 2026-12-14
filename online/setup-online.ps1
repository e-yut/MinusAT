param([switch]$Remove, [switch]$NoAdmin, [string]$User)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$TaskName = 'MinusAT online'
$root = Split-Path -Parent $PSScriptRoot
$state = Join-Path $PSScriptRoot 'state'
$node = Join-Path $root 'runtime\node\node.exe'
$cfDir = Join-Path $root 'runtime\cloudflared'
$cf = Join-Path $cfDir 'cloudflared.exe'
$tokenFile = Join-Path $state 'token.txt'
$cfg = Get-Content (Join-Path $PSScriptRoot 'config.json') -Raw | ConvertFrom-Json
if (-not $User) { $User = [Security.Principal.WindowsIdentity]::GetCurrent().Name }

function Finish([int]$code) { Write-Host ''; Read-Host 'Press Enter to close' | Out-Null; exit $code }

$startBat = Join-Path $PSScriptRoot 'start-online.bat'
$shortcut = Join-Path ([Environment]::GetFolderPath('Startup')) 'MinusAT online.lnk'

function Stop-Supervisor {
  foreach ($f in 'online.pid', 'cloudflared.pid') {
    $pidFile = Join-Path $state $f
    if (-not (Test-Path $pidFile)) { continue }
    $id = 0
    if (-not [int]::TryParse((Get-Content $pidFile -Raw).Trim(), [ref]$id)) { continue }
    $p = Get-Process -Id $id -ErrorAction SilentlyContinue
    if (-not $p -or $p.ProcessName -notin 'node', 'cloudflared') { continue }
    $kids = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$id" -ErrorAction SilentlyContinue)
    Stop-Process -Id $id -Force -ErrorAction SilentlyContinue
    foreach ($k in $kids) { if ($k.Name -in 'node.exe', 'cloudflared.exe') { Stop-Process -Id $k.ProcessId -Force -ErrorAction SilentlyContinue } }
  }
}

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
  [Security.Principal.WindowsBuiltInRole]::Administrator)
$hasTask = [bool](Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue)
$needAdmin = if ($Remove) { $hasTask } else { -not $NoAdmin }
if ($needAdmin -and -not $admin) {
  Write-Host 'Asking Windows for administrator permission (needed to start MinusAT when the PC boots)...'
  $a = @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"", '-User', "`"$User`"")
  if ($Remove) { $a += '-Remove' }
  try { Start-Process powershell -Verb RunAs -ArgumentList $a } catch { Write-Host 'Administrator permission was not given; nothing was changed.'; Finish 1 }
  exit 0
}

try {
  if (-not (Test-Path $node)) { throw "runtime\node\node.exe was not found in $root. Copy the whole MinusAT folder first." }

  if ($Remove) {
    $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if ($task) {
      Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
      Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
      Write-Host 'Automatic start removed.'
    }
    if (Test-Path $shortcut) { Remove-Item $shortcut -Force; Write-Host 'Start at sign-in removed.' }
    Stop-Supervisor
    if (Test-Path $tokenFile) {
      & $node (Join-Path $PSScriptRoot 'online.mjs') --offline
      Remove-Item $tokenFile -Force
      Write-Host 'Saved GitHub token deleted. Also delete the token on github.com (Settings > Developer settings).'
    }
    Write-Host 'MinusAT is no longer published online. start.bat works as before.'
    Finish 0
  }

  Write-Host "MinusAT online setup  (folder: $root, account: $User)"
  Write-Host ''

  # 1. Cloudflare tunnel program
  if (-not (Test-Path $cf)) {
    if (-not [Environment]::Is64BitOperatingSystem) { throw 'This PC runs 32-bit Windows, which is not supported.' }
    Write-Host '1/3  Downloading the Cloudflare tunnel program...'
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    New-Item -ItemType Directory -Force $cfDir | Out-Null
    Invoke-WebRequest -UseBasicParsing -OutFile $cf `
      -Uri 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe'
  } else { Write-Host '1/3  Cloudflare tunnel program already present.' }
  $ver = & $cf --version
  if ($LASTEXITCODE -ne 0) { throw 'The Cloudflare tunnel program does not run on this PC.' }
  Write-Host "     $ver"

  # 2. GitHub token that lets this PC update the public link
  New-Item -ItemType Directory -Force $state | Out-Null
  & icacls $state /grant "${User}:(OI)(CI)M" | Out-Null
  $keep = $false
  if (Test-Path $tokenFile) { $keep = (Read-Host '2/3  A GitHub token is already saved. Keep it? (Y/n)') -notmatch '^[nN]' }
  if (-not $keep) {
    Write-Host "2/3  Paste the GitHub token for $($cfg.repo) (Contents: Read and write) and press Enter."
    Write-Host '     The token stays hidden while you paste.'
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    while ($true) {
      $sec = Read-Host '     Token' -AsSecureString
      $tok = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)).Trim()
      if (-not $tok) { throw 'No token entered; nothing was changed.' }
      try {
        $r = Invoke-RestMethod -Uri "https://api.github.com/repos/$($cfg.repo)" -Headers @{
          Authorization = "Bearer $tok"; 'User-Agent' = 'MinusAT-online'; Accept = 'application/vnd.github+json' }
        if ($r.permissions.push) { break }
        Write-Host "     That token cannot write to $($cfg.repo). Give it 'Contents: Read and write' and try again."
      } catch { Write-Host "     GitHub did not accept that token ($($_.Exception.Message)). Try again." }
    }
    if (Test-Path $tokenFile) { Remove-Item $tokenFile -Force }
    [IO.File]::WriteAllText($tokenFile, $tok)
    & icacls $tokenFile /inheritance:r /grant:r "${User}:(R)" '*S-1-5-18:(F)' '*S-1-5-32-544:(F)' | Out-Null
    Write-Host '     Token accepted and saved.'
  }

  $mode = 'boot'
  if ($NoAdmin) {
    # 3. No administrator rights: run in a visible window, optionally at sign-in
    $mode = 'window'
    if ($hasTask) { throw 'The start-with-Windows task from the administrator setup exists. Run remove-online.bat first.' }
    $auto = (Read-Host '3/3  Start MinusAT online automatically whenever you sign in to Windows? (Y/n)') -notmatch '^[nN]'
    if ($auto) {
      $sc = (New-Object -ComObject WScript.Shell).CreateShortcut($shortcut)
      $sc.TargetPath = $startBat; $sc.WorkingDirectory = $root; $sc.WindowStyle = 7; $sc.Save()
      Write-Host '     It will start (minimised) each time you sign in.'
    } elseif (Test-Path $shortcut) { Remove-Item $shortcut -Force }
    Stop-Supervisor
    Start-Sleep -Seconds 2
    Start-Process -FilePath $startBat -WorkingDirectory $root -WindowStyle Minimized
  } else {
  # 3. Start at boot, without anyone signing in
  Write-Host '3/3  Setting MinusAT to start with Windows...'
  if (Test-Path $shortcut) { Remove-Item $shortcut -Force }
  Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  Stop-Supervisor
  $action = New-ScheduledTaskAction -Execute $node -Argument '"online\online.mjs"' -WorkingDirectory $root
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
  $boot = New-ScheduledTaskTrigger -AtStartup
  $boot.Delay = 'PT30S'
  try {
    $principal = New-ScheduledTaskPrincipal -UserId $User -LogonType S4U -RunLevel Limited
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $boot -Principal $principal -Settings $settings -Force | Out-Null
    Start-ScheduledTask -TaskName $TaskName
  } catch {
    Write-Host "     Starting at boot is not allowed for this account ($($_.Exception.Message))."
    Write-Host '     Falling back to starting when you sign in.'
    $mode = 'logon'
    $principal = New-ScheduledTaskPrincipal -UserId $User -LogonType Interactive -RunLevel Limited
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger (New-ScheduledTaskTrigger -AtLogOn -User $User) `
      -Principal $principal -Settings $settings -Force | Out-Null
    Start-ScheduledTask -TaskName $TaskName
  }
  }

  Write-Host '     Waiting for MinusAT to come online (up to 3 minutes)...'
  $statusFile = Join-Path $state 'status.json'
  $ok = $false
  $since = Get-Date
  for ($i = 0; $i -lt 90 -and -not $ok; $i++) {
    Start-Sleep -Seconds 2
    if ((Test-Path $statusFile) -and (Get-Item $statusFile).LastWriteTime -ge $since) {
      try { $s = Get-Content $statusFile -Raw | ConvertFrom-Json; $ok = [bool]$s.published } catch { }
    }
  }
  Write-Host ''
  if ($ok) {
    Write-Host 'MinusAT is online.'
    Write-Host "  Link to share : $($cfg.link)   (ready in a few minutes)"
    Write-Host "  Address today : $($s.url)   (changes after every restart; do not share this one)"
    if ($mode -eq 'logon') { Write-Host '  Note: after a restart someone must sign in to Windows on this PC before MinusAT starts.' }
    if ($mode -eq 'window') {
      Write-Host '  MinusAT runs in the minimised "MinusAT online" window. Closing it takes MinusAT offline.'
      Write-Host '  To start it again: double-click online\start-online.bat (or sign in, if you chose automatic start).'
    }
    Finish 0
  }
  Write-Host 'MinusAT did not come online. Last lines of online\state\online.log:'
  $logFile = Join-Path $state 'online.log'
  if (Test-Path $logFile) { Get-Content $logFile -Tail 15 | ForEach-Object { Write-Host "  $_" } } else { Write-Host '  (no log was written - the task did not start)' }
  Finish 1
} catch {
  Write-Host ''
  Write-Host "Setup stopped: $($_.Exception.Message)"
  Finish 1
}
