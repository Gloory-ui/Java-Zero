param(
    [string]$BaseUrl = "http://localhost:18080"
)

$ErrorActionPreference = "Stop"
$projectRoot = Split-Path -Parent $PSScriptRoot

$before = Invoke-RestMethod -Uri "$BaseUrl/tasks"
if ($before.Count -eq 0) {
    throw "Сначала запустите scripts/verify.ps1: для проверки сохранения нужна хотя бы одна задача."
}
$rememberedId = $before[0].id
Write-Host "До перезапуска найдена задача id=$rememberedId"

Push-Location $projectRoot
try {
    docker compose down
    if ($LASTEXITCODE -ne 0) { throw "docker compose down завершился ошибкой" }

    docker compose up -d
    if ($LASTEXITCODE -ne 0) { throw "docker compose up -d завершился ошибкой" }
} finally {
    Pop-Location
}

$ready = $false
for ($attempt = 1; $attempt -le 40; $attempt++) {
    try {
        $health = Invoke-RestMethod -Uri "$BaseUrl/health" -TimeoutSec 2
        if ($health.status -eq "ok") {
            $ready = $true
            break
        }
    } catch {
        Start-Sleep -Seconds 1
    }
}
if (-not $ready) { throw "API Gateway не стал готов после перезапуска" }

$after = Invoke-RestMethod -Uri "$BaseUrl/tasks"
$found = $false
foreach ($task in $after) {
    if ($task.id -eq $rememberedId) { $found = $true }
}
if (-not $found) {
    throw "Задача id=$rememberedId потеряна после docker compose down/up"
}

Write-Host "[PASS] Задача id=$rememberedId сохранилась в named volume db_data." -ForegroundColor Green
Write-Host "Важно: команда docker compose down -v намеренно не использовалась." -ForegroundColor Cyan
