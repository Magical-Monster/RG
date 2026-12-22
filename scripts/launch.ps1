$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $root 'YingjianCore.exe'
if (-not (Test-Path -LiteralPath $exe)) { throw "Executable not found: $exe" }
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
Start-Process -FilePath $exe -WorkingDirectory $root
Write-Output 'Yingjian Studio launched.'
