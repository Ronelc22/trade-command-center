"""
Trade Command Center MT5 - Windows Desktop Supervisor (Python + PySide6)
Conecta terminales MetaTrader 5 locales en Windows con el backend central.
Soporta múltiples terminales indicando la ruta de terminal64.exe si hay más de uno.
Dependencias: pip install PySide6 MetaTrader5 requests
"""
import math
import sys
import threading
import time
from datetime import datetime, timedelta, timezone
import requests
from PySide6.QtCore import Signal, QObject
from PySide6.QtWidgets import (
    QApplication,
    QHBoxLayout,
    QLabel,
    QLineEdit,
    QMainWindow,
    QMessageBox,
    QPushButton,
    QTableWidget,
    QTableWidgetItem,
    QTextEdit,
    QVBoxLayout,
    QWidget,
)

try:
    import MetaTrader5 as mt5
except ImportError:
    mt5 = None

COPIED_MAGIC = 905001


def resolve_filling_mode(symbol_info) -> int:
    if not mt5 or not symbol_info:
        return 0
    mode = getattr(symbol_info, "filling_mode", 0)
    if mode & 2:
        return mt5.ORDER_FILLING_IOC
    if mode & 1:
        return mt5.ORDER_FILLING_FOK
    return mt5.ORDER_FILLING_RETURN


def normalize_volume(symbol_info, raw_vol: float) -> float:
    vmin = float(getattr(symbol_info, "volume_min", 0.01) or 0.01)
    vmax = float(getattr(symbol_info, "volume_max", 100.0) or 100.0)
    vstep = float(getattr(symbol_info, "volume_step", 0.01) or 0.01)
    clamped = max(vmin, min(vmax, float(raw_vol or vmin)))
    steps = math.floor((clamped + 1e-9) / vstep)
    return round(max(vmin, steps * vstep), 2)


def find_copied_position(target_ticket: str, origin_uid: str, symbol: str):
    positions = mt5.positions_get() or []
    if target_ticket:
        for p in positions:
            if str(p.ticket) == str(target_ticket):
                return p
    expected_prefix = f"TCC_{origin_uid}"[:31]
    for p in positions:
        cmt = str(getattr(p, "comment", "") or "")
        if cmt == expected_prefix or (p.magic == COPIED_MAGIC and p.symbol == symbol and cmt.startswith("TCC_")):
            return p
    return None


class BridgeSignals(QObject):
    status_updated = Signal(dict)
    log_message = Signal(str)
    error_occurred = Signal(str)


class TradeCommandDesktopWindow(QMainWindow):
    def __init__(self):
        super().__init__()
        self.setWindowTitle("Trade Command Center MT5 — Windows PC Executor")
        self.resize(1140, 780)
        self.setStyleSheet(
            "QMainWindow, QWidget { background-color: #0b0f17; color: #f1f5f9; font-family: 'Segoe UI'; }"
            "QLineEdit { background: #111827; border: 1px solid #1e293b; padding: 8px; border-radius: 6px; }"
            "QPushButton { background: #10b981; color: #052e16; font-weight: 600; padding: 8px 16px; border-radius: 6px; }"
            "QTableWidget { background: #111827; border: 1px solid #1e293b; gridline-color: #1e293b; }"
            "QTextEdit { background: #0f1623; border: 1px solid #1e293b; color: #94a3b8; font-family: Consolas; font-size: 12px; }"
        )

        self.signals = BridgeSignals()
        self.signals.status_updated.connect(self.on_status_updated)
        self.signals.log_message.connect(self.append_log)
        self.signals.error_occurred.connect(self.on_error)
        self.running = False
        self.fencing_token = 1
        self.processed_cmd_ids = set()

        root = QWidget()
        layout = QVBoxLayout(root)

        header = QLabel("Trade Command Center MT5 · Agente Local Windows (PC)")
        header.setStyleSheet("font-size: 18px; font-weight: 700; padding: 6px 0;")
        layout.addWidget(header)

        form_row = QHBoxLayout()
        self.url_input = QLineEdit()
        self.url_input.setPlaceholderText("URL del Backend (ej. https://...run.app)")
        self.token_input = QLineEdit()
        self.token_input.setPlaceholderText("Agent Token (tcc_mt5_...)")
        self.token_input.setEchoMode(QLineEdit.Password)
        self.mt5_path_input = QLineEdit()
        self.mt5_path_input.setPlaceholderText("Ruta terminal64.exe (opcional si tienes 2+ MT5)")

        self.connect_btn = QPushButton("Conectar Terminal MT5")
        self.connect_btn.clicked.connect(self.toggle_agent)

        form_row.addWidget(self.url_input, 2)
        form_row.addWidget(self.token_input, 2)
        form_row.addWidget(self.mt5_path_input, 2)
        form_row.addWidget(self.connect_btn, 1)
        layout.addLayout(form_row)

        self.metrics_label = QLabel("Estado: Desconectado · Esperando enlace con terminal MetaTrader 5")
        self.metrics_label.setStyleSheet("color: #94a3b8; padding: 8px 0;")
        layout.addWidget(self.metrics_label)

        self.table = QTableWidget(0, 7)
        self.table.setHorizontalHeaderLabels(["Ticket", "Símbolo", "Tipo", "Volumen", "Precio", "SL / TP", "Beneficio"])
        layout.addWidget(self.table, 3)

        self.log_box = QTextEdit()
        self.log_box.setReadOnly(True)
        self.log_box.setPlaceholderText("Registro de eventos Master / Slave y ejecución...")
        layout.addWidget(self.log_box, 1)

        self.setCentralWidget(root)

    def append_log(self, text: str):
        ts = datetime.now().strftime("%H:%M:%S")
        self.log_box.append(f"[{ts}] {text}")

    def toggle_agent(self):
        if self.running:
            self.running = False
            self.connect_btn.setText("Conectar Terminal MT5")
            self.metrics_label.setText("Estado: Detenido por el operador")
            self.append_log("Agente detenido por el operador.")
            return

        if mt5 is None:
            QMessageBox.critical(self, "Error MT5", "Instala el paquete MetaTrader5: pip install MetaTrader5")
            return

        term_path = self.mt5_path_input.text().strip()
        ok = mt5.initialize(path=term_path) if term_path else mt5.initialize()
        if not ok:
            QMessageBox.critical(self, "Error MT5", f"No se pudo inicializar MetaTrader5: {mt5.last_error()}")
            return

        if not self.url_input.text().strip() or not self.token_input.text().strip():
            QMessageBox.warning(self, "Datos incompletos", "Ingresa la URL del Backend y el Agent Token.")
            return

        self.running = True
        self.processed_cmd_ids.clear()
        self.connect_btn.setText("Detener Agente")
        self.append_log("Conectado a MetaTrader 5. Sincronizando cada 500ms...")
        threading.Thread(target=self.heartbeat_loop, daemon=True).start()

    def send_event(self, base_url: str, headers: dict, payload: dict):
        try:
            r = requests.post(f"{base_url}/api/agent/event", json=payload, headers=headers, timeout=5)
            if r.ok:
                data = r.json()
                self.signals.log_message.emit(
                    f"Evento {payload['eventType']} ({payload['symbol']}) -> replicado={data.get('replicatedCount', 0)}"
                    + (f" bloqueo={data.get('blockedReason')}" if data.get("blockedReason") else "")
                )
        except Exception as exc:
            self.signals.log_message.emit(f"Error enviando evento {payload.get('eventType')}: {exc}")

    def send_ack(self, base_url: str, headers: dict, cmd: dict, ticket: str, status: str, err: str = ""):
        try:
            requests.post(
                f"{base_url}/api/agent/ack",
                json={
                    "commandId": cmd.get("commandId"),
                    "tradeId": cmd.get("tradeId") or cmd.get("id"),
                    "action": cmd.get("action", "OPEN"),
                    "brokerTicket": str(ticket),
                    "status": status,
                    "errorMessage": err,
                },
                headers=headers,
                timeout=5,
            )
        except Exception as exc:
            self.signals.log_message.emit(f"Error enviando ACK comando #{cmd.get('commandId')}: {exc}")

    def execute_instruction(self, base_url: str, headers: dict, cmd: dict):
        cmd_id = cmd.get("commandId")
        if cmd_id in self.processed_cmd_ids:
            return
        self.processed_cmd_ids.add(cmd_id)

        action = str(cmd.get("action") or "OPEN").upper()
        symbol = str(cmd.get("symbol") or "")
        direction = str(cmd.get("direction") or "BUY").upper()
        origin_uid = str(cmd.get("originTradeUid") or "")
        target_ticket = str(cmd.get("targetTicket") or "")
        raw_vol = float(cmd.get("volume") or 0.01)
        raw_sl = float(cmd.get("stopLoss") or 0.0)
        raw_tp = float(cmd.get("takeProfit") or 0.0)

        if action == "OPEN":
            if not mt5.symbol_select(symbol, True):
                err = f"Símbolo no disponible en MT5: {symbol}"
                self.signals.log_message.emit(f"ERROR OPEN {symbol}: {err}")
                self.send_ack(base_url, headers, cmd, "", "FAILED", err)
                return

            s_info = mt5.symbol_info(symbol)
            tick = mt5.symbol_info_tick(symbol)
            if not s_info or not tick:
                err = f"Sin cotización/info para {symbol}"
                self.signals.log_message.emit(f"ERROR OPEN {symbol}: {err}")
                self.send_ack(base_url, headers, cmd, "", "FAILED", err)
                return

            digits = int(s_info.digits)
            vol = normalize_volume(s_info, raw_vol)
            sl = round(raw_sl, digits) if raw_sl > 0 else 0.0
            tp = round(raw_tp, digits) if raw_tp > 0 else 0.0
            order_type = mt5.ORDER_TYPE_BUY if direction == "BUY" else mt5.ORDER_TYPE_SELL
            price = tick.ask if direction == "BUY" else tick.bid

            req = {
                "action": mt5.TRADE_ACTION_DEAL,
                "symbol": symbol,
                "volume": vol,
                "type": order_type,
                "price": price,
                "sl": sl,
                "tp": tp,
                "deviation": 30,
                "magic": COPIED_MAGIC,
                "comment": f"TCC_{origin_uid}"[:31],
                "type_time": mt5.ORDER_TIME_GTC,
                "type_filling": resolve_filling_mode(s_info),
            }
            res = mt5.order_send(req)
            if res and res.retcode in (mt5.TRADE_RETCODE_DONE, mt5.TRADE_RETCODE_DONE_PARTIAL, mt5.TRADE_RETCODE_PLACED):
                pos_ticket = str(res.order)
                pos = find_copied_position("", origin_uid, symbol)
                if pos:
                    pos_ticket = str(pos.ticket)
                self.signals.log_message.emit(f"OPEN OK: {direction} {vol} {symbol} -> Ticket #{pos_ticket}")
                self.send_ack(base_url, headers, cmd, pos_ticket, "OPEN", "")
            else:
                err = f"retcode={res.retcode if res else 'None'} {res.comment if res else mt5.last_error()}"
                self.signals.log_message.emit(f"ERROR OPEN {symbol}: {err}")
                self.send_ack(base_url, headers, cmd, "", "FAILED", err)
            return

        pos = find_copied_position(target_ticket, origin_uid, symbol)
        if not pos:
            err = f"Posición Slave no encontrada ({origin_uid})"
            self.signals.log_message.emit(f"WARN {action}: {err}")
            self.send_ack(base_url, headers, cmd, "", "FAILED", err)
            return

        s_info = mt5.symbol_info(pos.symbol)
        tick = mt5.symbol_info_tick(pos.symbol)

        if action in ("CLOSE", "PARTIAL_CLOSE"):
            if not s_info or not tick:
                self.send_ack(base_url, headers, cmd, str(pos.ticket), "FAILED", "Sin tick de cierre")
                return
            close_vol = float(pos.volume) if action == "CLOSE" else normalize_volume(s_info, raw_vol)
            close_type = mt5.ORDER_TYPE_SELL if pos.type == mt5.POSITION_TYPE_BUY else mt5.ORDER_TYPE_BUY
            close_price = tick.bid if pos.type == mt5.POSITION_TYPE_BUY else tick.ask
            req = {
                "action": mt5.TRADE_ACTION_DEAL,
                "symbol": pos.symbol,
                "volume": min(float(pos.volume), close_vol),
                "type": close_type,
                "position": pos.ticket,
                "price": close_price,
                "deviation": 30,
                "magic": COPIED_MAGIC,
                "comment": f"TCC_CLS_{origin_uid}"[:31],
                "type_time": mt5.ORDER_TIME_GTC,
                "type_filling": resolve_filling_mode(s_info),
            }
            res = mt5.order_send(req)
            if res and res.retcode in (mt5.TRADE_RETCODE_DONE, mt5.TRADE_RETCODE_DONE_PARTIAL):
                self.signals.log_message.emit(f"{action} OK: Ticket #{pos.ticket}")
                self.send_ack(base_url, headers, cmd, str(pos.ticket), "ACKED", "")
            else:
                err = f"retcode={res.retcode if res else 'None'} {res.comment if res else ''}"
                self.send_ack(base_url, headers, cmd, str(pos.ticket), "FAILED", err)
        elif action == "MODIFY":
            digits = int(s_info.digits) if s_info else 5
            sl = round(raw_sl, digits) if raw_sl > 0 else 0.0
            tp = round(raw_tp, digits) if raw_tp > 0 else 0.0
            req = {
                "action": mt5.TRADE_ACTION_SLTP,
                "symbol": pos.symbol,
                "position": pos.ticket,
                "sl": sl,
                "tp": tp,
            }
            res = mt5.order_send(req)
            if res and res.retcode in (mt5.TRADE_RETCODE_DONE, mt5.TRADE_RETCODE_NO_CHANGES):
                self.signals.log_message.emit(f"MODIFY OK: Ticket #{pos.ticket} SL={sl} TP={tp}")
                self.send_ack(base_url, headers, cmd, str(pos.ticket), "ACKED", "")
            else:
                err = f"retcode={res.retcode if res else 'None'} {res.comment if res else ''}"
                self.send_ack(base_url, headers, cmd, str(pos.ticket), "FAILED", err)

    def heartbeat_loop(self):
        base_url = self.url_input.text().strip().rstrip("/")
        token = self.token_input.text().strip()
        headers = {"X-Agent-Token": token, "Content-Type": "application/json"}
        known_master = {}
        initialized = False

        while self.running:
            try:
                info = mt5.account_info()
                positions = mt5.positions_get() or []
                if info:
                    curr_master = {}
                    for p in positions:
                        cmt = str(getattr(p, "comment", "") or "")
                        is_copied = (p.magic == COPIED_MAGIC) or cmt.startswith("TCC_")
                        if not is_copied:
                            tkt = str(p.ticket)
                            curr_master[tkt] = {
                                "ticket": tkt,
                                "uid": f"mt5_{info.login}_{tkt}",
                                "symbol": p.symbol,
                                "direction": "BUY" if p.type == 0 else "SELL",
                                "volume": float(p.volume),
                                "openPrice": float(p.price_open),
                                "sl": float(p.sl) if p.sl else 0.0,
                                "tp": float(p.tp) if p.tp else 0.0,
                                "profit": float(p.profit),
                                "swap": float(p.swap),
                            }

                    if initialized:
                        for tkt, cur in curr_master.items():
                            prev = known_master.get(tkt)
                            if not prev:
                                self.send_event(base_url, headers, {
                                    "eventType": "ORDER_OPEN",
                                    "originTradeUid": cur["uid"],
                                    "brokerTicket": tkt,
                                    "symbol": cur["symbol"],
                                    "direction": cur["direction"],
                                    "volume": cur["volume"],
                                    "openPrice": cur["openPrice"],
                                    "stopLoss": cur["sl"],
                                    "takeProfit": cur["tp"],
                                    "profit": cur["profit"],
                                    "swap": cur["swap"],
                                    "isCopiedOrigin": False,
                                    "env": "PC",
                                    "fencingToken": self.fencing_token,
                                })
                            else:
                                if abs(cur["sl"] - prev["sl"]) > 1e-6:
                                    self.send_event(base_url, headers, {
                                        "eventType": "MODIFY_SL",
                                        "originTradeUid": cur["uid"],
                                        "brokerTicket": tkt,
                                        "symbol": cur["symbol"],
                                        "direction": cur["direction"],
                                        "volume": cur["volume"],
                                        "openPrice": cur["openPrice"],
                                        "stopLoss": cur["sl"],
                                        "takeProfit": cur["tp"],
                                        "isCopiedOrigin": False,
                                        "env": "PC",
                                        "fencingToken": self.fencing_token,
                                    })
                                if abs(cur["tp"] - prev["tp"]) > 1e-6:
                                    self.send_event(base_url, headers, {
                                        "eventType": "MODIFY_TP",
                                        "originTradeUid": cur["uid"],
                                        "brokerTicket": tkt,
                                        "symbol": cur["symbol"],
                                        "direction": cur["direction"],
                                        "volume": cur["volume"],
                                        "openPrice": cur["openPrice"],
                                        "stopLoss": cur["sl"],
                                        "takeProfit": cur["tp"],
                                        "isCopiedOrigin": False,
                                        "env": "PC",
                                        "fencingToken": self.fencing_token,
                                    })
                                if cur["volume"] < prev["volume"] - 1e-6:
                                    self.send_event(base_url, headers, {
                                        "eventType": "PARTIAL_CLOSE",
                                        "originTradeUid": cur["uid"],
                                        "brokerTicket": tkt,
                                        "symbol": cur["symbol"],
                                        "direction": cur["direction"],
                                        "volume": cur["volume"],
                                        "openPrice": cur["openPrice"],
                                        "stopLoss": cur["sl"],
                                        "takeProfit": cur["tp"],
                                        "profit": cur["profit"],
                                        "isCopiedOrigin": False,
                                        "env": "PC",
                                        "fencingToken": self.fencing_token,
                                    })

                        for tkt, prev in known_master.items():
                            if tkt not in curr_master:
                                close_price = prev["openPrice"]
                                profit = prev["profit"]
                                comm = 0.0
                                deals = mt5.history_deals_get(
                                    datetime.now(timezone.utc) - timedelta(days=7),
                                    datetime.now(timezone.utc) + timedelta(minutes=5),
                                    position=int(tkt),
                                )
                                if deals:
                                    out_deals = [d for d in deals if d.entry in (mt5.DEAL_ENTRY_OUT, mt5.DEAL_ENTRY_OUT_BY)]
                                    if out_deals:
                                        last_d = out_deals[-1]
                                        close_price = float(last_d.price)
                                        profit = sum(float(d.profit) for d in out_deals)
                                        comm = sum(float(d.commission) for d in deals)
                                self.send_event(base_url, headers, {
                                    "eventType": "ORDER_CLOSE",
                                    "originTradeUid": prev["uid"],
                                    "brokerTicket": tkt,
                                    "symbol": prev["symbol"],
                                    "direction": prev["direction"],
                                    "volume": prev["volume"],
                                    "openPrice": prev["openPrice"],
                                    "closePrice": close_price,
                                    "profit": profit,
                                    "commission": comm,
                                    "swap": prev["swap"],
                                    "isCopiedOrigin": False,
                                    "env": "PC",
                                    "fencingToken": self.fencing_token,
                                })

                    known_master = curr_master
                    initialized = True

                    open_pos_payload = []
                    for p in positions:
                        cmt = str(getattr(p, "comment", "") or "")
                        is_copied = (p.magic == COPIED_MAGIC) or cmt.startswith("TCC_")
                        item = {
                            "ticket": str(p.ticket),
                            "symbol": p.symbol,
                            "direction": "BUY" if p.type == 0 else "SELL",
                            "volume": float(p.volume),
                            "openPrice": float(p.price_open),
                            "stopLoss": float(p.sl) if p.sl else None,
                            "takeProfit": float(p.tp) if p.tp else None,
                            "profit": float(p.profit),
                            "swap": float(p.swap),
                            "isCopied": is_copied,
                        }
                        if cmt.startswith("TCC_") and len(cmt) > 4:
                            item["originTradeUid"] = cmt[4:]
                        open_pos_payload.append(item)

                    t0 = time.perf_counter()
                    payload = {
                        "balance": float(info.balance),
                        "equity": float(info.equity),
                        "marginUsed": float(info.margin),
                        "marginFree": float(info.margin_free),
                        "marginLevel": float(info.margin_level),
                        "floatingPnl": float(info.profit),
                        "openPositionsCount": len(positions),
                        "openPositions": open_pos_payload,
                        "env": "PC",
                    }
                    r = requests.post(f"{base_url}/api/agent/heartbeat", json=payload, headers=headers, timeout=5)
                    latency = int((time.perf_counter() - t0) * 1000)
                    if r.ok:
                        data = r.json()
                        self.fencing_token = int(data.get("fencingToken", 1))
                        authorized = bool(data.get("authorizedToExecute", False))
                        if authorized:
                            for cmd in data.get("pendingInstructions", []):
                                self.execute_instruction(base_url, headers, cmd)

                        self.signals.status_updated.emit({
                            "account": payload,
                            "latency": latency,
                            "authorized": authorized,
                            "fencingToken": self.fencing_token,
                            "positions": [
                                (
                                    p.ticket,
                                    p.symbol,
                                    "BUY" if p.type == 0 else "SELL",
                                    p.volume,
                                    p.price_open,
                                    f"{p.sl or '-'} / {p.tp or '-'}",
                                    f"{p.profit:.2f}",
                                )
                                for p in positions
                            ],
                        })
                    else:
                        self.signals.error_occurred.emit(f"HTTP {r.status_code}: {r.text[:120]}")
            except Exception as exc:
                self.signals.error_occurred.emit(str(exc))
            time.sleep(0.5)

    def on_status_updated(self, data: dict):
        acc = data["account"]
        auth = "AUTORIZADO" if data["authorized"] else "STANDBY (VPS ACTIVO)"
        self.metrics_label.setText(
            f"Conectado · Balance: {acc['balance']:.2f} · Equity: {acc['equity']:.2f} · "
            f"Latencia: {data['latency']}ms · Executor: {auth} · Token #{data['fencingToken']}"
        )
        rows = data["positions"]
        self.table.setRowCount(len(rows))
        for idx, row in enumerate(rows):
            for col, val in enumerate(row):
                self.table.setItem(idx, col, QTableWidgetItem(str(val)))

    def on_error(self, message: str):
        self.metrics_label.setText(f"Error de sincronización: {message}")


if __name__ == "__main__":
    app = QApplication(sys.argv)
    win = TradeCommandDesktopWindow()
    win.show()
    sys.exit(app.exec())
