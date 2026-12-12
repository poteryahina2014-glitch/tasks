# Список желаний в Obsidian — запуск из планировщика (задача «Желания в Obsidian», каждый час).
# Запускает zhelaniya_obsidian.mjs с пределом 2 минуты; ошибка, зависание или оборванный прошлый запуск — окно.
# Журнал — «Журнал желаний Obsidian.txt» в папке проекта (его пишет и сам скрипт).
$ErrorActionPreference = 'Stop'
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$Log = Join-Path (Split-Path -Parent $Here) 'Журнал желаний Obsidian.txt'
$Mark = Join-Path $Here 'zhelaniya.running'
$Node = 'D:\Programms\Node\node.exe'
$LimitSec = 120

function Write-Log([string]$t) { Add-Content -LiteralPath $Log -Value "$(Get-Date -Format 'yyyy-MM-dd HH:mm')  $t" -Encoding UTF8 }
function Show-Problem([string]$t) {
    Write-Log "ОКНО: $t"
    try { (New-Object -ComObject WScript.Shell).Popup("$t`n`nЖурнал: $Log", 0, 'Желания в Obsidian — ошибка', 48) | Out-Null } catch {}
}

if (Test-Path -LiteralPath $Mark) {
    Show-Problem "Прошлый запуск оборвался на полпути (начался $(Get-Content -LiteralPath $Mark -TotalCount 1)). Этот запущен заново."
}
Set-Content -LiteralPath $Mark -Value (Get-Date -Format 'yyyy-MM-dd HH:mm') -Encoding UTF8
try {
    if (-not (Test-Path -LiteralPath 'K:\Мой диск\Obsidian')) { Write-Log 'диск K: (Google Диск) не подключён — пропуск'; return }
    $p = Start-Process -FilePath $Node -ArgumentList "`"$(Join-Path $Here 'zhelaniya_obsidian.mjs')`"" -WorkingDirectory $Here -WindowStyle Hidden -PassThru
    if (-not $p.WaitForExit($LimitSec * 1000)) {
        $p.Kill()
        Show-Problem "Скрипт работал дольше $LimitSec с и остановлен. Список в Obsidian не обновлён."
    } elseif ($p.ExitCode -ne 0) {
        $last = (Get-Content -LiteralPath $Log -Encoding UTF8 -Tail 1)
        Show-Problem "Список в Obsidian не обновлён.`n$last"
    }
} catch {
    Show-Problem "Сбой запуска: $($_.Exception.Message)"
} finally {
    Remove-Item -LiteralPath $Mark -ErrorAction SilentlyContinue
}
