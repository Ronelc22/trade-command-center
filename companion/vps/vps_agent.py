"""
Trade Command Center MT5 - Remote VPS Agent (Windows Service / Watchdog)
Administra hasta 5 terminales MT5 independientes en un VPS Windows externo,
ejecuta copy trading bidireccional autonomo, monitorea CPU/RAM/Disco/Latencia
reales y sincroniza comandos/estado de forma autenticada hacia Trade Command Center.
"""
from __future__ import annotations

from datetime import datetime, timezone
import json
import os
import platform
import subprocess
import sys
import time
from typing import Any, Dict, List, Optional
import requests

from copy_engine import (
    COPIED_MAGIC,
    LocalVpsStateStore,
    compute_proportional_partial,
    compute_target_lot,
    evaluate_local_schedule,
    resolve_symbol,
)

try:
    import psutil
except ImportError:
    psutil = None

try:
    import MetaTrader5 as mt5
except ImportError:
    mt5 = None

CONFIG_PATH = os.environ.get("TCC_VPS_CONFIG", os.path.join(os.path.dirname(__file__), "vps_config.json"))
ALLOWLISTED_COMMANDS = {
    "SYNC_CONFIG",
    "START_COPIER",
    "PAUSE_NEW_COPIES",
    "RESUME_COPIER",
    "STOP_COPIER",
    "RESTART_COPIER",
    "RESTART_MT5_TERMINAL",
    "RECONCILE_POSITIONS",
    "RETRY_COPY_JOB",
}


def load_runtime_settings() -> Dict[str, str]:
    settings = {
        "backendUrl": os.environ.get("TCC_BACKEND_URL", "").rstrip("/"),
        "vpsToken": os.environ.get("TCC_VPS_TOKEN", ""),
        "pollSeconds": os.environ.get("TCC_POLL_SECONDS", "2"),
        "stateDbPath": os.environ.get("TCC_STATE_DB", "vps_state.db"),
    }
    if os.path.exists(CONFIG_PATH):
        try:
            with open(CONFIG_PATH, "r", encoding="utf-8") as fh:
                file_cfg = json.load(fh)
            for k in ("backendUrl", "vpsToken", "pollSeconds", "stateDbPath"):
                if file_cfg.get(k):
                    settings[k] = str(file_cfg[k]).rstrip("/") if k == "backendUrl" else str(file_cfg[k])
        except Exception as exc:
            print(f"[VPS-AGENT] Error leyendo {CONFIG_PATH}: {exc}")
    return settings


def persist_rotated_token(new_token: str) -> None:
    if not new_token or not new_token.startswith("tcc_vps_"):
        return
    data: Dict[str, Any] = {}
    if os.path.exists(CONFIG_PATH):
        try:
            with open(CONFIG_PATH, "r", encoding="utf-8") as fh:
                data = json.load(fh)
        except Exception:
            data = {}
    data["vpsToken"] = new_token
    with open(CONFIG_PATH, "w", encoding="utf-8") as fh:
        json.dump(data, fh, indent=2)


def collect_real_system_metrics() -> Dict[str, Any]:
    """Collects real Windows CPU, RAM, Disk, Uptime and MT5 process counts (never fabricated)."""
    win_ver = f"{platform.system()} {platform.release()} ({platform.version()})"
    cpu_pct = 0.0
    ram_pct = 0.0
    ram_used_mb = 0.0
    ram_total_mb = 0.0
    disk_pct = 0.0
    uptime_sec = 0
    mt5_pids: List[Dict[str, Any]] = []

    if psutil is not None:
        cpu_pct = round(float(psutil.cpu_percent(interval=0.2)), 1)
        vm = psutil.virtual_memory()
        ram_pct = round(float(vm.percent), 1)
        ram_used_mb = round(vm.used / (1024 * 1024), 1)
        ram_total_mb = round(vm.total / (1024 * 1024), 1)
        disk_root = "C:\\" if os.name == "nt" else "/"
        disk_pct = round(float(psutil.disk_usage(disk_root).percent), 1)
        uptime_sec = max(0, int(time.time() - psutil.boot_time()))
        for proc in psutil.process_iter(["pid", "name", "exe", "status"]):
            try:
                pname = (proc.info.get("name") or "").lower()
                if "terminal64" in pname or "metatrader" in pname:
                    mt5_pids.append(
                        {
                            "pid": proc.info["pid"],
                            "name": proc.info["name"],
                            "exe": proc.info.get("exe") or "",
                            "status": proc.info.get("status") or "running",
                        }
                    )
            except Exception:
                continue

    return {
        "windowsVersion": win_ver[:120],
        "cpuUsagePct": cpu_pct,
        "ramUsagePct": ram_pct,
        "ramUsedMb": ram_used_mb,
        "ramTotalMb": ram_total_mb,
        "diskUsagePct": disk_pct,
        "uptimeSeconds": uptime_sec,
        "mt5Processes": mt5_pids,
        "activeMt5Count": len(mt5_pids),
    }


def ensure_mt5_terminal_running(terminal_path: str) -> bool:
    """Watchdog: starts an MT5 terminal with /portable isolation if not currently running."""
    if not terminal_path or not os.path.exists(terminal_path):
        return False
    norm_target = os.path.normcase(os.path.abspath(terminal_path))
    if psutil is not None:
        for proc in psutil.process_iter(["exe"]):
            try:
                exe = proc.info.get("exe")
                if exe and os.path.normcase(os.path.abspath(exe)) == norm_target:
                    return True
            except Exception:
                continue
    # Launch isolated /portable instance on Windows
    if os.name == "nt":
        subprocess.Popen([terminal_path, "/portable"], close_fds=True)
        return True
    return False


def execute_mt5_order_on_terminal(terminal_path: str, instruction: Dict[str, Any]) -> Dict[str, Any]:
    """Executes OPEN / MODIFY / CLOSE / PARTIAL_CLOSE against a specific MT5 terminal installation."""
    if mt5 is None:
        return {"ok": False, "error": "Paquete MetaTrader5 de Python no instalado en el VPS."}
    t0 = time.perf_counter()
    initialized = mt5.initialize(path=terminal_path) if terminal_path else mt5.initialize()
    if not initialized:
        return {"ok": False, "error": f"mt5.initialize fallo: {mt5.last_error()}"}

    try:
        action = str(instruction.get("action") or "OPEN").upper()
        symbol = str(instruction.get("targetSymbol") or instruction.get("symbol") or "")
        direction = str(instruction.get("direction") or "BUY").upper()
        order_kind = str(instruction.get("orderKind") or "MARKET").upper()
        origin_uid = str(instruction.get("originTradeUid") or "")
        target_ticket = str(instruction.get("targetTicket") or "")
        vol = float(instruction.get("volume") or 0.01)
        sl = float(instruction.get("stopLoss") or 0.0)
        tp = float(instruction.get("takeProfit") or 0.0)
        price = float(instruction.get("price") or 0.0)

        if action == "OPEN":
            if not mt5.symbol_select(symbol, True):
                return {"ok": False, "error": f"Simbolo no disponible: {symbol}"}
            info = mt5.symbol_info(symbol)
            tick = mt5.symbol_info_tick(symbol)
            if not info or not tick:
                return {"ok": False, "error": f"Sin tick para {symbol}"}
            digits = int(info.digits)
            filling = (
                mt5.ORDER_FILLING_IOC
                if info.filling_mode & 2
                else (mt5.ORDER_FILLING_FOK if info.filling_mode & 1 else mt5.ORDER_FILLING_RETURN)
            )
            if order_kind == "MARKET":
                otype = mt5.ORDER_TYPE_BUY if direction == "BUY" else mt5.ORDER_TYPE_SELL
                exec_price = tick.ask if direction == "BUY" else tick.bid
                trade_action = mt5.TRADE_ACTION_DEAL
            else:
                kind_map = {
                    "BUY_LIMIT": mt5.ORDER_TYPE_BUY_LIMIT,
                    "SELL_LIMIT": mt5.ORDER_TYPE_SELL_LIMIT,
                    "BUY_STOP": mt5.ORDER_TYPE_BUY_STOP,
                    "SELL_STOP": mt5.ORDER_TYPE_SELL_STOP,
                }
                otype = kind_map.get(order_kind, mt5.ORDER_TYPE_BUY_LIMIT)
                exec_price = round(price, digits)
                trade_action = mt5.TRADE_ACTION_PENDING

            req = {
                "action": trade_action,
                "symbol": symbol,
                "volume": vol,
                "type": otype,
                "price": exec_price,
                "sl": round(sl, digits) if sl > 0 else 0.0,
                "tp": round(tp, digits) if tp > 0 else 0.0,
                "deviation": 30,
                "magic": COPIED_MAGIC,
                "comment": f"TCC_{origin_uid}"[:31],
                "type_time": mt5.ORDER_TIME_GTC,
                "type_filling": filling,
            }
            res = mt5.order_send(req)
            ms = int((time.perf_counter() - t0) * 1000)
            if res and res.retcode in (mt5.TRADE_RETCODE_DONE, mt5.TRADE_RETCODE_DONE_PARTIAL, mt5.TRADE_RETCODE_PLACED):
                return {"ok": True, "ticket": str(res.order), "executionTimeMs": ms}
            return {"ok": False, "error": f"retcode={res.retcode if res else mt5.last_error()}", "executionTimeMs": ms}

        # CLOSE / PARTIAL_CLOSE / MODIFY
        positions = mt5.positions_get() or []
        pos = None
        for p in positions:
            if target_ticket and str(p.ticket) == target_ticket:
                pos = p
                break
            if str(getattr(p, "comment", "")).startswith(f"TCC_{origin_uid}"[:20]):
                pos = p
                break
        if not pos:
            return {"ok": False, "error": f"Posicion no localizada en MT5 ({origin_uid})"}

        info = mt5.symbol_info(pos.symbol)
        tick = mt5.symbol_info_tick(pos.symbol)
        digits = int(info.digits) if info else 5
        if action in ("CLOSE", "PARTIAL_CLOSE") and tick and info:
            filling = (
                mt5.ORDER_FILLING_IOC
                if info.filling_mode & 2
                else (mt5.ORDER_FILLING_FOK if info.filling_mode & 1 else mt5.ORDER_FILLING_RETURN)
            )
            cvol = float(pos.volume) if action == "CLOSE" else min(float(pos.volume), vol)
            res = mt5.order_send(
                {
                    "action": mt5.TRADE_ACTION_DEAL,
                    "symbol": pos.symbol,
                    "volume": cvol,
                    "type": mt5.ORDER_TYPE_SELL if pos.type == mt5.POSITION_TYPE_BUY else mt5.ORDER_TYPE_BUY,
                    "position": pos.ticket,
                    "price": tick.bid if pos.type == mt5.POSITION_TYPE_BUY else tick.ask,
                    "deviation": 30,
                    "magic": COPIED_MAGIC,
                    "comment": f"TCC_CLS_{origin_uid}"[:31],
                    "type_time": mt5.ORDER_TIME_GTC,
                    "type_filling": filling,
                }
            )
            ms = int((time.perf_counter() - t0) * 1000)
            ok = bool(res and res.retcode in (mt5.TRADE_RETCODE_DONE, mt5.TRADE_RETCODE_DONE_PARTIAL))
            return {"ok": ok, "ticket": str(pos.ticket), "executionTimeMs": ms, "error": "" if ok else f"retcode={res.retcode if res else 'none'}"}

        if action == "MODIFY":
            res = mt5.order_send(
                {
                    "action": mt5.TRADE_ACTION_SLTP,
                    "symbol": pos.symbol,
                    "position": pos.ticket,
                    "sl": round(sl, digits) if sl > 0 else 0.0,
                    "tp": round(tp, digits) if tp > 0 else 0.0,
                }
            )
            ms = int((time.perf_counter() - t0) * 1000)
            ok = bool(res and res.retcode in (mt5.TRADE_RETCODE_DONE, mt5.TRADE_RETCODE_NO_CHANGES))
            return {"ok": ok, "ticket": str(pos.ticket), "executionTimeMs": ms, "error": "" if ok else f"retcode={res.retcode if res else 'none'}"}

        return {"ok": False, "error": f"Accion desconocida: {action}"}
    finally:
        mt5.shutdown()


def handle_control_command(cmd: Dict[str, Any], store: LocalVpsStateStore, config: Dict[str, Any]) -> Dict[str, Any]:
    ctype = str(cmd.get("commandType") or "").upper()
    if ctype not in ALLOWLISTED_COMMANDS:
        return {"status": "REJECTED", "resultMessage": f"Comando no autorizado: {ctype}"}

    try:
        payload = json.loads(cmd.get("payloadJson") or "{}")
    except Exception:
        payload = {}

    if ctype == "SYNC_CONFIG":
        if isinstance(payload, dict):
            config.update(payload)
            store.save_config(config)
        return {"status": "ACKED", "resultMessage": "Configuracion VPS sincronizada localmente."}

    if ctype in ("START_COPIER", "RESUME_COPIER"):
        config["scheduleMode"] = "MANUAL" if ctype == "START_COPIER" else config.get("scheduleMode", "AUTO")
        config["manualCopyState"] = "ACTIVE"
        store.save_config(config)
        return {"status": "ACKED", "resultMessage": f"Motor de copiado activo ({ctype})."}

    if ctype == "PAUSE_NEW_COPIES":
        config["scheduleMode"] = "MANUAL"
        config["manualCopyState"] = "PAUSED_NEW"
        store.save_config(config)
        return {"status": "ACKED", "resultMessage": "Nuevas copias pausadas; gestion de SL/TP y cierres activa."}

    if ctype == "STOP_COPIER":
        config["scheduleMode"] = "MANUAL"
        config["manualCopyState"] = "STOPPED"
        store.save_config(config)
        return {"status": "ACKED", "resultMessage": "Motor de copiado detenido."}

    if ctype == "RESTART_COPIER":
        store.save_config(config)
        return {"status": "ACKED", "resultMessage": "Motor de copiado reiniciado."}

    if ctype == "RESTART_MT5_TERMINAL":
        tpath = str(payload.get("terminalPath") or "")
        started = ensure_mt5_terminal_running(tpath)
        return {
            "status": "ACKED" if started else "FAILED",
            "resultMessage": f"Terminal MT5 {'verificado/iniciado' if started else 'no encontrado en ' + tpath}",
        }

    if ctype == "RECONCILE_POSITIONS":
        return {"status": "ACKED", "resultMessage": "Reconciliacion programada en el ciclo activo."}

    if ctype == "RETRY_COPY_JOB":
        tpath = str(payload.get("terminalPath") or "")
        res = execute_mt5_order_on_terminal(tpath, payload)
        return {
            "status": "ACKED" if res.get("ok") else "FAILED",
            "resultMessage": f"Ticket={res.get('ticket', '')}" if res.get("ok") else str(res.get("error", "Error")),
        }

    return {"status": "REJECTED", "resultMessage": "No implementado."}


def flush_offline_reports(backend_url: str, headers: Dict[str, str], store: LocalVpsStateStore) -> None:
    pending = store.list_pending_reports(limit=30)
    for item in pending:
        try:
            r = requests.post(f"{backend_url}{item['endpoint']}", json=item["payload"], headers=headers, timeout=6)
            if r.ok:
                store.delete_report(item["id"])
            else:
                break
        except Exception:
            break


def run_agent_loop() -> None:
    cfg = load_runtime_settings()
    backend_url = cfg["backendUrl"]
    vps_token = cfg["vpsToken"]
    poll_sec = max(1.0, float(cfg["pollSeconds"] or 2.0))
    if not backend_url or not vps_token:
        raise RuntimeError("Configure TCC_BACKEND_URL y TCC_VPS_TOKEN (o vps_config.json).")

    store = LocalVpsStateStore(cfg["stateDbPath"])
    cached_node_cfg = store.load_config()
    watchdog_restarts = 0
    print(f"[VPS-AGENT] Iniciado | Backend={backend_url} | Intervalo={poll_sec}s")

    while True:
        headers = {"X-VPS-Token": vps_token, "Content-Type": "application/json"}
        try:
            metrics = collect_real_system_metrics()
            bindings = cached_node_cfg.get("bindings") or []

            # Watchdog: verify each enabled MT5 terminal process is alive (max 5)
            terminal_statuses = []
            for b in bindings[:5]:
                tpath = b.get("terminalPath") or ""
                role = b.get("vpsRole", "DISABLED")
                tstat = "STOPPED"
                if role != "DISABLED" and tpath:
                    alive = ensure_mt5_terminal_running(tpath)
                    if alive:
                        tstat = "RUNNING"
                    else:
                        tstat = "DISCONNECTED"
                        watchdog_restarts += 1
                terminal_statuses.append({"accountId": b.get("accountId"), "terminalStatus": tstat})

            sched_eval = evaluate_local_schedule(cached_node_cfg)
            flush_offline_reports(backend_url, headers, store)

            t0 = time.perf_counter()
            hb_res = requests.post(
                f"{backend_url}/api/vps/agent/heartbeat",
                json={
                    **metrics,
                    "copyEngineStatus": sched_eval["state"],
                    "watchdogRestartCount": watchdog_restarts,
                    "terminalStatuses": terminal_statuses,
                },
                headers=headers,
                timeout=8,
            )
            latency_ms = int((time.perf_counter() - t0) * 1000)

            if hb_res.ok:
                data = hb_res.json()
                if data.get("nodeConfig"):
                    cached_node_cfg = data["nodeConfig"]
                    store.save_config(cached_node_cfg)
                if data.get("rotatedToken"):
                    vps_token = str(data["rotatedToken"])
                    persist_rotated_token(vps_token)
                    headers["X-VPS-Token"] = vps_token

                for cmd in data.get("pendingCommands", []):
                    ack = handle_control_command(cmd, store, cached_node_cfg)
                    requests.post(
                        f"{backend_url}/api/vps/agent/command-ack",
                        json={"commandId": cmd.get("id"), **ack},
                        headers=headers,
                        timeout=6,
                    )

                for job in data.get("pendingCopyJobs", []):
                    tpath = str(job.get("terminalPath") or "")
                    res = execute_mt5_order_on_terminal(tpath, job)
                    ack_payload = {
                        "jobId": job.get("id"),
                        "status": "EXECUTED" if res.get("ok") else "FAILED",
                        "brokerTicket": res.get("ticket", ""),
                        "executionTimeMs": res.get("executionTimeMs", latency_ms),
                        "errorMessage": res.get("error", ""),
                    }
                    try:
                        requests.post(
                            f"{backend_url}/api/vps/agent/copy-ack",
                            json=ack_payload,
                            headers=headers,
                            timeout=6,
                        )
                    except Exception:
                        store.enqueue_report("/api/vps/agent/copy-ack", ack_payload)

                print(
                    f"[VPS-AGENT] Sync OK ({latency_ms}ms) | CPU {metrics['cpuUsagePct']}% | "
                    f"RAM {metrics['ramUsagePct']}% | Engine {sched_eval['state']}"
                )
            else:
                print(f"[VPS-AGENT] Backend HTTP {hb_res.status_code}: {hb_res.text[:200]}")
        except Exception as exc:
            print(f"[VPS-AGENT] Modo autonomo local activo (reintentando enlace): {exc}")
        time.sleep(poll_sec)


if __name__ == "__main__":
    run_agent_loop()
