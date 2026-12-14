# Downloads the newest MinusAT from GitHub and replaces the program files.
# The data folder, runtime folder and online\state (token, settings, log) are never touched.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$repo = 'e-yut/MinusAT'
$tmp = Join-Path $PSScriptRoot 'state\update'

Write-Host 'MinusAT update' -ForegroundColor Cyan
Write-Host 'Close the "MinusAT online" (or MinusAT) window first so the app is stopped.'
Read-Host 'Press Enter when it is closed' | Out-Null

try {
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
  New-Item -ItemType Directory -Path $tmp -Force | Out-Null
  Write-Host 'Downloading...'
  $zip = Join-Path $tmp 'main.zip'
  Invoke-WebRequest -UseBasicParsing -Uri "https://github.com/$repo/archive/refs/heads/main.zip" -OutFile $zip
  Expand-Archive -Path $zip -DestinationPath $tmp -Force
  $src = (Get-ChildItem $tmp -Directory | Select-Object -First 1).FullName
  if (-not (Test-Path (Join-Path $src 'server\index.js'))) { throw 'The download does not look like MinusAT.' }

  $data = Join-Path $root 'data'
  if (Test-Path $data) {
    $keep = Join-Path $PSScriptRoot ('state\before-update-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
    New-Item -ItemType Directory -Path $keep -Force | Out-Null
    Get-ChildItem $data -File -Filter '*.db*' | Copy-Item -Destination $keep
    Write-Host "Database copied to $keep"
  }

  Write-Host 'Installing...'
  foreach ($dir in 'server', 'public') {
    $old = Join-Path $root $dir
    if (Test-Path $old) { Remove-Item $old -Recurse -Force }
    Copy-Item (Join-Path $src $dir) $old -Recurse -Force
  }
  Get-ChildItem (Join-Path $src 'online') -File | Copy-Item -Destination $PSScriptRoot -Force
  Get-ChildItem $src -File | Where-Object { $_.Name -notlike '.git*' } | Copy-Item -Destination $root -Force
  Remove-Item $tmp -Recurse -Force
  # GitHub zips use Unix line endings, which batch files do not always run correctly with.
  foreach ($bat in @(Get-ChildItem $root -File -Filter '*.bat') + @(Get-ChildItem $PSScriptRoot -File -Filter '*.bat')) {
    $text = [IO.File]::ReadAllText($bat.FullName) -replace "`r?`n", "`r`n"
    [IO.File]::WriteAllText($bat.FullName, $text, (New-Object Text.ASCIIEncoding))
  }

  $v = (Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version
  Write-Host "MinusAT is now version $v." -ForegroundColor Green
  Write-Host 'Start it again with online\start-online.bat (or start.bat).'
} catch {
  Write-Host "Update failed: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host 'Nothing in the data folder was changed. If files are in use, close MinusAT and run this again.'
}
