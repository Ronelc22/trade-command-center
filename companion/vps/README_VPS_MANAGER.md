# REMOTE VPS MANAGER — Guía de Instalación Real en VPS Windows

Esta infraestructura conecta un **VPS Windows externo** con **Trade Command Center MT5** para ejecutar el motor de copy trading bidireccional y hasta **5 terminales MetaTrader 5** 24/7 sin depender de tu PC personal.

## 1. Preparar las 5 Terminales MetaTrader 5 en el VPS (`/portable`)
Para ejecutar múltiples cuentas simultáneamente en el mismo servidor Windows sin conflictos de sesión:

1. Copia la carpeta de instalación de MetaTrader 5 en rutas independientes:
   - `C:\MT5_Terminals\Terminal1\terminal64.exe`
   - `C:\MT5_Terminals\Terminal2\terminal64.exe`
   - `C:\MT5_Terminals\Terminal3\terminal64.exe`
   - `C:\MT5_Terminals\Terminal4\terminal64.exe`
   - `C:\MT5_Terminals\Terminal5\terminal64.exe`
2. Inicia cada terminal con el parámetro `/portable` (el agente lo hace automáticamente) e inicia sesión en cada cuenta de broker.
3. Activa **Algo Trading** en cada terminal MT5 si también utilizas el EA `TradeCommandCenterEA.mq5`.

## 2. Instalar el Remote VPS Agent como Servicio Windows
1. En **Trade Command Center -> Remote VPS -> VPS Connection**, registra tu VPS externo y copia el **VPS Agent Token** (`tcc_vps_...`).
2. Descarga desde **Remote VPS -> Settings**:
   - `vps_agent.py`
   - `copy_engine.py`
   - `install_windows_service.ps1`
3. Abre PowerShell como Administrador en tu VPS Windows y ejecuta:

```powershell
powershell -ExecutionPolicy Bypass -File .\install_windows_service.ps1 `
  -BackendUrl "https://TU-URL-DE-TRADE-COMMAND-CENTER" `
  -VpsToken "tcc_vps_TU_TOKEN"
```

El instalador configura `vps_state.db` (persistencia SQLite local para continuar operando incluso si Trade Command Center se cierra o hay un microcorte de red) y registra un servicio Windows con reinicio automático ante caídas o reinicio del VPS.

## 3. Seguridad de Red y Acceso RDP
- **Nunca expongas el puerto TCP 3389 directamente a todo Internet.**
- La conexión entre el VPS y Trade Command Center siempre la inicia el agente saliente sobre **HTTPS (TLS)** usando un token rotatorio (`X-VPS-Token`).
- Para abrir el escritorio remoto del VPS de forma segura, utiliza **Tailscale**, **WireGuard** o un **Túnel SSH** (`ssh -L 13389:127.0.0.1:3389 user@vps-ip`) y apunta el campo **RDP Endpoint** de Trade Command Center a esa IP privada del túnel.
