# Runs the QA tools, creating their private Python environment the first time.
$ErrorActionPreference = 'Stop'
$python = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
if (-not (Test-Path $python)) {
    python -m venv (Join-Path $PSScriptRoot '.venv')
    & $python -m pip install --quiet --disable-pip-version-check -r (Join-Path $PSScriptRoot 'requirements.txt')
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
}
Push-Location $PSScriptRoot
try { & $python -m excelqa @args } finally { Pop-Location }
exit $LASTEXITCODE
