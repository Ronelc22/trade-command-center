"""
Trade Command Center MT5 - Autonomous Headless Copy Engine (Windows VPS)
Corre de forma autonoma dentro del VPS incluso si el PC del usuario se apaga
o si Trade Command Center pierde conectividad temporalmente.
"""
from __future__ import annotations

from datetime import datetime, timezone
import json
import math
import os
import sqlite3
import time
from typing import Any, Dict, List, Optional
from zoneinfo import ZoneInfo

COPIED_MAGIC = 905001
ALLOWED_ORDER_KINDS = {"MARKET", "BUY_LIMIT", "SELL_LIMIT", "BUY_STOP", "SELL_STOP"}


class LocalVpsStateStore:
    """SQLite persistent store on the Windows VPS for offline resilience & idempotency."""

    def __init__(self, db_path: str = "vps_state.db") -> None:
        self.db_path = db_path
        self.conn = sqlite3.connect(db_path, check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self._init_schema()

    def _init_schema(self) -> None:
        cur = self.conn.cursor()
        cur.executescript(
            """
            CREATE TABLE IF NOT EXISTS copied_origins (
                target_account_id INTEGER NOT NULL,
                origin_trade_uid TEXT NOT NULL,
                broker_ticket TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'OPEN',
                volume REAL NOT NULL DEFAULT 0.0,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (target_account_id, origin_trade_uid)
            );
            CREATE TABLE IF NOT EXISTS pending_reports (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                endpoint TEXT NOT NULL,
                payload_json TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS cached_config (
                key TEXT PRIMARY KEY,
                value_json TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            """
        )
        self.conn.commit()

    def save_config(self, config: Dict[str, Any]) -> None:
        now = datetime.now(timezone.utc).isoformat()
        self.conn.execute(
            "INSERT INTO cached_config(key, value_json, updated_at) VALUES('node_config', ?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at",
            (json.dumps(config), now),
        )
        self.conn.commit()

    def load_config(self) -> Dict[str, Any]:
        row = self.conn.execute(
            "SELECT value_json FROM cached_config WHERE key='node_config'"
        ).fetchone()
        if not row:
            return {}
        try:
            return json.loads(row["value_json"])
        except Exception:
            return {}

    def has_copied_origin(self, target_account_id: int, origin_trade_uid: str) -> bool:
        row = self.conn.execute(
            "SELECT 1 FROM copied_origins WHERE target_account_id=? AND origin_trade_uid=?",
            (target_account_id, origin_trade_uid),
        ).fetchone()
        return row is not None

    def get_copied_origin(self, target_account_id: int, origin_trade_uid: str) -> Optional[Dict[str, Any]]:
        row = self.conn.execute(
            "SELECT * FROM copied_origins WHERE target_account_id=? AND origin_trade_uid=?",
            (target_account_id, origin_trade_uid),
        ).fetchone()
        return dict(row) if row else None

    def upsert_copied_origin(
        self,
        target_account_id: int,
        origin_trade_uid: str,
        broker_ticket: str,
        status: str,
        volume: float,
    ) -> None:
        now = datetime.now(timezone.utc).isoformat()
        self.conn.execute(
            """
            INSERT INTO copied_origins(target_account_id, origin_trade_uid, broker_ticket, status, volume, updated_at)
            VALUES(?, ?, ?, ?, ?, ?)
            ON CONFLICT(target_account_id, origin_trade_uid)
            DO UPDATE SET broker_ticket=excluded.broker_ticket, status=excluded.status,
                          volume=excluded.volume, updated_at=excluded.updated_at
            """,
            (target_account_id, origin_trade_uid, broker_ticket, status, volume, now),
        )
        self.conn.commit()

    def enqueue_report(self, endpoint: str, payload: Dict[str, Any]) -> None:
        now = datetime.now(timezone.utc).isoformat()
        self.conn.execute(
            "INSERT INTO pending_reports(endpoint, payload_json, created_at) VALUES(?, ?, ?)",
            (endpoint, json.dumps(payload), now),
        )
        self.conn.commit()

    def list_pending_reports(self, limit: int = 50) -> List[Dict[str, Any]]:
        rows = self.conn.execute(
            "SELECT id, endpoint, payload_json FROM pending_reports ORDER BY id ASC LIMIT ?",
            (limit,),
        ).fetchall()
        return [{"id": r["id"], "endpoint": r["endpoint"], "payload": json.loads(r["payload_json"])} for r in rows]

    def delete_report(self, report_id: int) -> None:
        self.conn.execute("DELETE FROM pending_reports WHERE id=?", (report_id,))
        self.conn.commit()


def _parse_hhmm(val: str) -> int:
    try:
        parts = val.strip().split(":")
        return int(parts[0]) * 60 + int(parts[1])
    except Exception:
        return -1


def evaluate_local_schedule(config: Dict[str, Any], now_utc: Optional[datetime] = None) -> Dict[str, Any]:
    """DST-aware local schedule evaluator matching backend vpsScheduler.ts."""
    now = now_utc or datetime.now(timezone.utc)
    mode = str(config.get("scheduleMode", "AUTO")).upper()
    manual_state = str(config.get("manualCopyState", "ACTIVE")).upper()
    rules = config.get("schedules") or []
    exceptions = config.get("scheduleExceptions") or []

    if mode == "MANUAL":
        if manual_state == "ACTIVE":
            return {"allow_new": True, "allow_lifecycle": True, "state": "RUNNING"}
        if manual_state == "PAUSED_NEW":
            return {"allow_new": False, "allow_lifecycle": True, "state": "PAUSED_NEW"}
        return {"allow_new": False, "allow_lifecycle": False, "state": "STOPPED"}

    active_rules = [r for r in rules if r.get("isActive", True)]
    if not active_rules:
        return {"allow_new": True, "allow_lifecycle": True, "state": "RUNNING"}

    primary_tz = active_rules[0].get("timezone") or "America/New_York"
    try:
        z = ZoneInfo(primary_tz)
    except Exception:
        z = ZoneInfo("UTC")

    local_dt = now.astimezone(z)
    local_date = local_dt.strftime("%Y-%m-%d")

    for ex in exceptions:
        if ex.get("exceptionDate") == local_date:
            ex_type = ex.get("exceptionType", "HOLIDAY_BLOCK")
            if ex_type == "HOLIDAY_BLOCK":
                return {"allow_new": False, "allow_lifecycle": True, "state": "PAUSED_NEW"}
            s_min = _parse_hhmm(str(ex.get("startTime", "00:00")))
            e_min = _parse_hhmm(str(ex.get("endTime", "00:00")))
            cur_min = local_dt.hour * 60 + local_dt.minute
            in_win = (s_min <= cur_min < e_min) if s_min < e_min else (cur_min >= s_min or cur_min < e_min)
            return {
                "allow_new": in_win,
                "allow_lifecycle": True,
                "state": "RUNNING" if in_win else "PAUSED_NEW",
            }

    for rule in active_rules:
        try:
            rtz = ZoneInfo(rule.get("timezone") or primary_tz)
        except Exception:
            rtz = z
        ldt = now.astimezone(rtz)
        # Python weekday: Mon=0..Sun=6 -> convert to JS Sun=0..Sat=6
        js_day = (ldt.weekday() + 1) % 7
        prev_day = (js_day + 6) % 7
        try:
            days = json.loads(rule.get("daysOfWeekJson", "[1,2,3,4,5]"))
        except Exception:
            days = [1, 2, 3, 4, 5]
        s_min = _parse_hhmm(str(rule.get("startTime", "08:00")))
        e_min = _parse_hhmm(str(rule.get("endTime", "17:00")))
        cur_min = ldt.hour * 60 + ldt.minute
        if s_min < 0 or e_min < 0:
            continue
        if s_min == e_min and js_day in days:
            return {"allow_new": True, "allow_lifecycle": True, "state": "RUNNING"}
        if s_min < e_min and js_day in days and s_min <= cur_min < e_min:
            return {"allow_new": True, "allow_lifecycle": True, "state": "RUNNING"}
        if s_min > e_min and ((js_day in days and cur_min >= s_min) or (prev_day in days and cur_min < e_min)):
            return {"allow_new": True, "allow_lifecycle": True, "state": "RUNNING"}

    return {"allow_new": False, "allow_lifecycle": True, "state": "PAUSED_NEW"}


def resolve_symbol(source_symbol: str, source_binding: Dict[str, Any], target_binding: Dict[str, Any], mappings: List[Dict[str, Any]]) -> str:
    raw = str(source_symbol or "").strip()
    stripped = raw
    sp = str(source_binding.get("symbolPrefix") or "")
    ss = str(source_binding.get("symbolSuffix") or "")
    if sp and stripped.startswith(sp):
        stripped = stripped[len(sp):]
    if ss and stripped.endswith(ss):
        stripped = stripped[:-len(ss)]

    raw_u = raw.upper()
    stripped_u = stripped.upper()
    canonical = stripped_u

    for m in mappings:
        if m.get("accountId") in (source_binding.get("accountId"), None):
            if str(m.get("brokerSymbol", "")).upper() in (raw_u, stripped_u) or str(m.get("canonicalSymbol", "")).upper() == stripped_u:
                canonical = str(m.get("canonicalSymbol", stripped_u)).upper()
                break

    for m in mappings:
        if m.get("accountId") == target_binding.get("accountId") and str(m.get("canonicalSymbol", "")).upper() in (canonical, raw_u):
            return str(m.get("brokerSymbol"))
    for m in mappings:
        if m.get("accountId") is None and str(m.get("canonicalSymbol", "")).upper() in (canonical, raw_u):
            return str(m.get("brokerSymbol"))

    return f"{target_binding.get('symbolPrefix', '')}{stripped}{target_binding.get('symbolSuffix', '')}"


def normalize_lot(raw_vol: float, min_lot: float, max_lot: float, step: float = 0.01) -> float:
    safe_step = step if step > 0 else 0.01
    clamped = max(min_lot, min(max_lot, float(raw_vol)))
    steps = math.floor((clamped + 1e-9) / safe_step)
    return round(max(min_lot, steps * safe_step), 4)


def compute_target_lot(
    target_binding: Dict[str, Any],
    source_volume: float,
    source_balance: float,
    target_balance: float,
    target_equity: float,
    entry_price: float,
    stop_loss: Optional[float],
) -> float:
    mode = str(target_binding.get("lotMode", "RISK_PERCENT")).upper()
    val = float(target_binding.get("lotValue", 1.0) or 1.0)
    min_lot = float(target_binding.get("minLot", 0.01) or 0.01)
    max_lot = float(target_binding.get("maxLot", 10.0) or 10.0)

    if mode == "SAME":
        return normalize_lot(source_volume, min_lot, max_lot)
    if mode == "FIXED_LOT":
        return normalize_lot(val, min_lot, max_lot)
    if mode == "MULTIPLIER":
        return normalize_lot(source_volume * val, min_lot, max_lot)
    if mode in ("BALANCE_PROPORTIONAL", "EQUITY_PROPORTIONAL"):
        ratio = (target_balance / source_balance) if source_balance > 0 else 1.0
        return normalize_lot(source_volume * ratio, min_lot, max_lot)

    # RISK_PERCENT
    risk_pct = float(target_binding.get("riskPercent", 1.0) or 1.0)
    capital = target_equity if target_equity > 0 else target_balance
    risk_money = (capital * risk_pct) / 100.0
    if not stop_loss or stop_loss <= 0 or abs(entry_price - stop_loss) <= 0:
        return normalize_lot(min_lot, min_lot, max_lot)
    sl_dist = abs(entry_price - stop_loss)
    # Approximate pip/point scaling when broker spec unavailable offline
    digits = 2 if entry_price > 200 else (3 if entry_price > 20 else 5)
    points = sl_dist / (10 ** (-digits))
    if points <= 0:
        return normalize_lot(min_lot, min_lot, max_lot)
    return normalize_lot(risk_money / points, min_lot, max_lot)


def compute_proportional_partial(
    source_before: float,
    source_remaining: float,
    target_current: float,
    min_lot: float = 0.01,
    max_lot: float = 100.0,
) -> float:
    if source_before <= 0 or source_remaining <= 0:
        return target_current
    closed_ratio = min(1.0, max(0.0, (source_before - source_remaining) / source_before))
    if closed_ratio >= 0.999:
        return target_current
    close_vol = normalize_lot(target_current * closed_ratio, min_lot, min(max_lot, target_current))
    if target_current - close_vol < min_lot:
        return target_current
    return close_vol
