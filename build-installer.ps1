# Builds dist\Folio-Setup-<version>.exe with Inno Setup.
# Usage:  powershell -ExecutionPolicy Bypass -File build-installer.ps1 [-Version 1.2.1]
param([string]$Version = '1.2.1')
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot

$iscc = @(
  "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe",
  "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe",
  "$env:ProgramFiles\Inno Setup 6\ISCC.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $iscc) { throw 'Inno Setup 6 not found. Install it with: winget install JRSoftware.InnoSetup' }

$node = (Get-Command node -ErrorAction Stop).Source
if (-not (Test-Path "$root\node_modules\monaco-editor\min") -or -not (Test-Path "$root\node_modules\pdfjs-dist\build")) {
  Push-Location $root; npm install; Pop-Location
}
if (-not (Test-Path "$root\public\icon.ico")) { & "$root\tools\make-icon.ps1" }

& $iscc "/DAppVersion=$Version" "/DNodeExe=$node" "$root\installer\Folio.iss"
if ($LASTEXITCODE -ne 0) { throw "ISCC failed ($LASTEXITCODE)" }
Get-Item "$root\dist\Folio-Setup-$Version.exe" | Select-Object FullName, @{n='MB';e={[math]::Round($_.Length/1MB,1)}}
