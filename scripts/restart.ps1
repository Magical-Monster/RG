param(
  [switch]$NoBuild,
  [switch]$Fresh,
  [int]$Port = 9333,
  [string]$UserData = ''
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $root 'YingjianCore.exe'
if (-not (Test-Path -LiteralPath $exe)) { throw "Executable not found: $exe" }

# Ask the running window to close first so the current project can settle.
Get-Process -Name YingjianCore -ErrorAction SilentlyContinue |
  Where-Object { $_.Path -eq $exe -and $_.MainWindowHandle -ne 0 } |
  ForEach-Object { [void]$_.CloseMainWindow() }
Start-Sleep -Milliseconds 700
Get-Process -Name YingjianCore -ErrorAction SilentlyContinue |
  Where-Object { $_.Path -eq $exe } |
  ForEach-Object { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue }
Start-Sleep -Milliseconds 500

Push-Location $root
try {
  if (-not $NoBuild) {
    & npm run build
    if ($LASTEXITCODE -ne 0) { throw 'Workspace build failed' }
  }
  & npm run package
  if ($LASTEXITCODE -ne 0) { throw 'app.asar packaging failed' }
  & npm run install-app
  if ($LASTEXITCODE -ne 0) { throw 'app.asar install failed' }
} finally {
  Pop-Location
}

if (-not $UserData) {
  $UserData = Join-Path $root '.e2e-user-data'
}
$userDataFull = [System.IO.Path]::GetFullPath($UserData)
$rootFull = [System.IO.Path]::GetFullPath($root)
if ($Fresh) {
  if ($userDataFull -eq $rootFull -or -not $userDataFull.StartsWith($rootFull + [System.IO.Path]::DirectorySeparatorChar)) {
    throw "Refusing to clear a test data directory outside the workspace: $userDataFull"
  }
  if (Test-Path -LiteralPath $userDataFull) { Remove-Item -LiteralPath $userDataFull -Recurse -Force }
}

$env:YINGJIAN_USER_DATA = $userDataFull
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
$stdout = Join-Path $root '.e2e-app.log'
$stderr = Join-Path $root '.e2e-app.err'
Start-Process -FilePath $exe -ArgumentList "--remote-debugging-port=$Port" -WorkingDirectory $root -RedirectStandardOutput $stdout -RedirectStandardError $stderr | Out-Null

$ready = $false
for ($i = 0; $i -lt 40; $i++) {
  Start-Sleep -Milliseconds 500
  try {
    $targets = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/list" -TimeoutSec 2
    if ($targets | Where-Object { $_.url -like '*app.asar*dist*renderer*' }) { $ready = $true; break }
  } catch { }
}
if (-not $ready) {
  Write-Output 'APP_NOT_READY'
  if (Test-Path $stderr) { Get-Content $stderr -Tail 30 }
  exit 1
}
Write-Output "APP_READY port=$Port userData=$userDataFull"
