# Trade Command Center MT5 — Guía Técnica de Despliegue e Integración

## 1. Integración de Terminales MetaTrader 5 (MQL5)
1. En el dashboard web o escritorio, crea una cuenta MT5 en **Cuentas MT5**.
2. Copia el **Agent Token** (`tcc_mt5_...`) generado una sola vez.
3. En MetaTrader 5 (`Herramientas -> Opciones -> Asesores Expertos`), habilita **Permitir WebRequest para las URLs listadas** y agrega la URL HTTPS de tu backend.
4. Compila `TradeCommandCenterEA.mq5` en MetaEditor y adjúntalo a un gráfico con `InpBackendUrl`, `InpAgentToken` e `InpExecutionEnv` (`PC` o `VPS`).

## 2. Aplicación de Escritorio Windows (PySide6)
1. Instala Python 3.11+ en Windows y ejecuta:
   `pip install PySide6 MetaTrader5 requests`
2. Ejecuta:
   `python companion/desktop/trade_command_desktop.py`

## 3. Ejecución 24/7 en VPS y Single Active Executor
- Cada cuenta mantiene un `fencingToken` único y un `executionLease` con vencimiento.
- Al transferir la autoridad desde **Execution Manager** (`PC <-> VPS`), el servidor incrementa el `fencingToken` y rechaza cualquier orden emitida por el entorno anterior, evitando ejecuciones duplicadas.
- Si cierras la app de Windows mientras el VPS es el ejecutor activo, el VPS continúa replicando operaciones sin interrupción.

## 4. Seguridad
- Las credenciales de trading de MT5 nunca se envían ni almacenan en el servidor central.
- Los agentes se autentican exclusivamente mediante tokens SHA-256 (`X-Agent-Token`).
- Todas las mutaciones de riesgo, transferencias y paradas de emergencia quedan registradas en `audit_logs`.
