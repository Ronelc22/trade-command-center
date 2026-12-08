<#
.SYNOPSIS
  Instalador oficial de Remote VPS Agent como Servicio Windows 24/7
  para Trade Command Center MT5.
.EXAMPLE
  powershell -ExecutionPolicy Bypass -File install_windows_service.ps1 -BackendUrl "https://tu-app.run.app" -VpsToken "tcc_vps_..."
#>
param(
  [Parameter(Mandatory=$true)][string]$BackendUrl,
  [Parameter(Mandatory=$true)][string]$VpsToken,
  [string]$InstallDir = "C:\TCC_VPS_Agent",
  [int]$PollSeconds = 2
)

$ErrorActionPreference = "Stop"

Write-Host "[1/5] Preparando directorio $InstallDir ..." -ForegroundColor Cyan
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null

Write-Host "[2/5] Verificando Python e instalando dependencias reales (MetaTrader5, psutil, requests, tzdata)..." -ForegroundColor Cyan
python -m pip install --upgrade pip
python -m pip install MetaTrader5 psutil requests tzdata

Write-Host "[3/5] Escribiendo configuracion local segura..." -ForegroundColor Cyan
$cfg = @{
  backendUrl = $BackendUrl.TrimEnd('/')
  vpsToken = $VpsToken
  pollSeconds = $PollSeconds
  stateDbPath = "$InstallDir\vps_state.db"
} | ConvertTo-Json -Depth 4
Set-Content -Path "$InstallDir\vps_config.json" -Value $cfg -Encoding UTF8

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Copy-Item -Path "$scriptDir\vps_agent.py" -Destination "$InstallDir\vps_agent.py" -Force
Copy-Item -Path "$scriptDir\copy_engine.py" -Destination "$InstallDir\copy_engine.py" -Force

Write-Host "[4/5] Registrando Servicio / Tarea Persistente de Arranque Automatico..." -ForegroundColor Cyan
$pythonExe = (Get-Command python).Source
$nssm = Get-Command nssm -ErrorAction SilentlyContinue

if ($nssm) {
  & nssm stop TCCRemoteVpsAgent 2>$null
  & nssm remove TCCRemoteVpsAgent confirm 2>$null
  & nssm install TCCRemoteVpsAgent $pythonExe "$InstallDir\vps_agent.py"
  & nssm set TCCRemoteVpsAgent AppDirectory $InstallDir
  & nssm set TCCRemoteVpsAgent AppStdout "$InstallDir\agent_stdout.log"
  & nssm set TCCRemoteVpsAgent AppStderr "$InstallDir\agent_stderr.log"
  & nssm set TCCRemoteVpsAgent Start SERVICE_AUTO_START
  & nssm set TCCRemoteVpsAgent AppRestartDelay 3000
  & nssm start TCCRemoteVpsAgent
  Write-Host "Servicio Windows TCCRemoteVpsAgent iniciado via NSSM." -ForegroundColor Green
} else {
  $taskName = "TCCRemoteVpsAgent"
  $action = New-ScheduledTaskAction -Execute $pythonExe -Argument "`"$InstallDir\vps_agent.py`"" -WorkingDirectory $InstallDir
  $trigger = New-ScheduledTaskTrigger -AtStartup
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit (New-TimeSpan -Days 3650)
  $principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
  Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Force | Out-Null
  Start-ScheduledTask -TaskName $taskName
  Write-Host "Tarea de Sistema SYSTEM '$taskName' registrada con reinicio automatico." -ForegroundColor Green
}

Write-Host "[5/5] Verificacion de seguridad RDP:" -ForegroundColor Yellow
Write-Host " - No expongas el puerto RDP 3389 directamente a Internet."
Write-Host " - Usa Tailscale, WireGuard o Tunel SSH para conectarte de forma privada a tu VPS."
Write-Host "Instalacion completada." -ForegroundColor Green
