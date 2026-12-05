param(
    [string]$BaseUrl = "http://localhost:18080"
)

$ErrorActionPreference = "Stop"

function Assert-Equal {
    param($Actual, $Expected, [string]$Message)
    if ($Actual -ne $Expected) {
        throw "$Message. Ожидалось: $Expected; получено: $Actual"
    }
    Write-Host "[PASS] $Message" -ForegroundColor Green
}

$stamp = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()

$gateway = Invoke-RestMethod -Uri "$BaseUrl/health"
Assert-Equal $gateway.status "ok" "API Gateway отвечает"

$user = Invoke-RestMethod -Method Post -Uri "$BaseUrl/users" `
    -ContentType "application/json" `
    -Body (@{ name = "Student $stamp"; email = "student-$stamp@example.test" } | ConvertTo-Json)
Assert-Equal $user.name "Student $stamp" "POST /users создаёт пользователя"

$updatedUser = Invoke-RestMethod -Method Put -Uri "$BaseUrl/users/$($user.id)" `
    -ContentType "application/json" `
    -Body (@{ name = "Defence Student $stamp"; email = "student-$stamp@example.test" } | ConvertTo-Json)
Assert-Equal $updatedUser.name "Defence Student $stamp" "PUT /users/{id} обновляет пользователя"

$task = Invoke-RestMethod -Method Post -Uri "$BaseUrl/tasks" `
    -ContentType "application/json" `
    -Body (@{ userId = $user.id; title = "Docker defence $stamp" } | ConvertTo-Json)
Assert-Equal $task.status "NEW" "POST /tasks создаёт задачу через взаимодействие сервисов"

$task = Invoke-RestMethod -Method Put -Uri "$BaseUrl/tasks/$($task.id)" `
    -ContentType "application/json" `
    -Body (@{ title = $task.title; status = "IN_PROGRESS" } | ConvertTo-Json)
Assert-Equal $task.status "IN_PROGRESS" "PUT /tasks/{id} меняет статус"

$task = Invoke-RestMethod -Method Put -Uri "$BaseUrl/tasks/$($task.id)" `
    -ContentType "application/json" `
    -Body (@{ title = $task.title; status = "COMPLETED" } | ConvertTo-Json)
Assert-Equal $task.status "COMPLETED" "Задача переводится в COMPLETED"

$notifications = Invoke-RestMethod -Uri "$BaseUrl/notifications"
$createdNotification = $null
foreach ($notification in $notifications) {
    if ($notification.userId -eq $user.id) {
        $createdNotification = $notification
    }
}
if (-not $createdNotification) {
    throw "Сервис уведомлений не сохранил событие о завершении задачи"
}
Write-Host "[PASS] learning-service вызвал notifications-service по HTTP" -ForegroundColor Green

$disposable = Invoke-RestMethod -Method Post -Uri "$BaseUrl/users" `
    -ContentType "application/json" `
    -Body (@{ name = "Disposable"; email = "delete-$stamp@example.test" } | ConvertTo-Json)
Invoke-RestMethod -Method Delete -Uri "$BaseUrl/users/$($disposable.id)"
$allUsers = Invoke-RestMethod -Uri "$BaseUrl/users"
foreach ($candidate in $allUsers) {
    if ($candidate.id -eq $disposable.id) {
        throw "DELETE /users/{id} не удалил временного пользователя"
    }
}
Write-Host "[PASS] DELETE /users/{id} удаляет пользователя" -ForegroundColor Green

[pscustomobject]@{
    UserId              = $user.id
    TaskId              = $task.id
    TaskStatus          = $task.status
    NotificationId      = $createdNotification.id
    NotificationMessage = $createdNotification.message
} | ConvertTo-Json

Write-Host "Все CRUD- и межсервисные проверки пройдены." -ForegroundColor Cyan
