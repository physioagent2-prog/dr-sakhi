"""
backend/db_sync.py — Dual-Write Sync Layer (AWS RDS Primary + Supabase Backup).

Writes go to AWS RDS first (primary) and are mirrored to Supabase (secondary/backup).
If AWS RDS is temporarily unreachable (e.g., SG/network maintenance), operations
log the error and fall back to Supabase so the clinic application stays available.
"""

import json
import logging
import re
import uuid
from typing import Any, Dict, List, Optional
from sqlalchemy import text
from backend.database import get_engine
from backend.supabase_client import get_supabase

logger = logging.getLogger(__name__)

_IDENTIFIER_RE = re.compile(r"^[a-zA-Z_][a-zA-Z0-9_]*$")


def _validate_ident(name: str) -> str:
    if not _IDENTIFIER_RE.match(name):
        raise ValueError(f"Unsafe SQL identifier: {name!r}")
    return name


def _serialize_val(val: Any) -> Any:
    if isinstance(val, (dict, list)):
        return json.dumps(val)
    return val


def _clean_row(record: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    if not record:
        return record
    out = {}
    for k, v in record.items():
        if isinstance(v, uuid.UUID):
            out[k] = str(v)
        else:
            out[k] = v
    return out


def dual_insert(table: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    """Insert a row into AWS RDS (primary) and Supabase (backup).

    Ensures the same UUID `id` is used across both databases when not already provided.
    Returns the inserted record dict.
    """
    _validate_ident(table)
    row = dict(payload)
    if "id" not in row or row["id"] is None:
        row["id"] = str(uuid.uuid4())

    rds_record: Optional[Dict[str, Any]] = None
    engine = get_engine()
    if engine is not None:
        try:
            cols = [_validate_ident(k) for k in row.keys()]
            placeholders = [f":{c}" for c in cols]
            params = {k: _serialize_val(v) for k, v in row.items()}
            sql = text(
                f"INSERT INTO public.{table} ({', '.join(cols)}) "
                f"VALUES ({', '.join(placeholders)}) RETURNING *"
            )
            with engine.begin() as conn:
                res = conn.execute(sql, params).mappings().first()
                if res:
                    rds_record = _clean_row(dict(res))
        except Exception as exc:
            logger.error(f"[DUAL-WRITE RDS INSERT] table={table} error={exc}")

    # Mirror to Supabase backup
    sb_record: Optional[Dict[str, Any]] = None
    try:
        sb = get_supabase()
        resp = sb.table(table).insert(row).execute()
        if resp.data:
            sb_record = _clean_row(resp.data[0])
    except Exception as exc:
        logger.error(f"[DUAL-WRITE SUPABASE INSERT] table={table} error={exc}")

    if rds_record is not None:
        return rds_record
    if sb_record is not None:
        return sb_record
    raise RuntimeError(f"Dual-write insert failed on both RDS and Supabase for {table}")


def dual_upsert(
    table: str,
    payload: Dict[str, Any],
    conflict_cols: List[str],
) -> Dict[str, Any]:
    """Upsert a row into AWS RDS (primary) and Supabase (backup)."""
    _validate_ident(table)
    conflict = [_validate_ident(c) for c in conflict_cols]
    row = dict(payload)

    rds_record: Optional[Dict[str, Any]] = None
    engine = get_engine()
    if engine is not None:
        try:
            cols = [_validate_ident(k) for k in row.keys()]
            placeholders = [f":{c}" for c in cols]
            update_cols = [c for c in cols if c not in conflict]
            update_clause = ", ".join(f"{c} = EXCLUDED.{c}" for c in update_cols)
            params = {k: _serialize_val(v) for k, v in row.items()}
            sql = text(
                f"INSERT INTO public.{table} ({', '.join(cols)}) "
                f"VALUES ({', '.join(placeholders)}) "
                f"ON CONFLICT ({', '.join(conflict)}) DO UPDATE SET {update_clause} "
                f"RETURNING *"
            )
            with engine.begin() as conn:
                res = conn.execute(sql, params).mappings().first()
                if res:
                    rds_record = _clean_row(dict(res))
        except Exception as exc:
            logger.error(f"[DUAL-WRITE RDS UPSERT] table={table} error={exc}")

    sb_record: Optional[Dict[str, Any]] = None
    try:
        sb = get_supabase()
        resp = sb.table(table).upsert(row, on_conflict=",".join(conflict)).execute()
        if resp.data:
            sb_record = _clean_row(resp.data[0])
    except Exception as exc:
        logger.error(f"[DUAL-WRITE SUPABASE UPSERT] table={table} error={exc}")

    if rds_record is not None:
        return rds_record
    if sb_record is not None:
        return sb_record
    raise RuntimeError(f"Dual-write upsert failed on both RDS and Supabase for {table}")


def dual_update(
    table: str,
    match_col: str,
    match_val: Any,
    updates: Dict[str, Any],
) -> Optional[Dict[str, Any]]:
    """Update matching rows in AWS RDS (primary) and Supabase (backup)."""
    _validate_ident(table)
    _validate_ident(match_col)

    rds_record: Optional[Dict[str, Any]] = None
    engine = get_engine()
    if engine is not None:
        try:
            cols = [_validate_ident(k) for k in updates.keys()]
            set_clause = ", ".join(f"{c} = :{c}" for c in cols)
            params = {k: _serialize_val(v) for k, v in updates.items()}
            params["_match_val"] = match_val
            sql = text(
                f"UPDATE public.{table} SET {set_clause} "
                f"WHERE {match_col} = :_match_val RETURNING *"
            )
            with engine.begin() as conn:
                res = conn.execute(sql, params).mappings().first()
                if res:
                    rds_record = _clean_row(dict(res))
        except Exception as exc:
            logger.error(f"[DUAL-WRITE RDS UPDATE] table={table} error={exc}")

    sb_record: Optional[Dict[str, Any]] = None
    try:
        sb = get_supabase()
        resp = sb.table(table).update(updates).eq(match_col, match_val).execute()
        if resp.data:
            sb_record = _clean_row(resp.data[0])
    except Exception as exc:
        logger.error(f"[DUAL-WRITE SUPABASE UPDATE] table={table} error={exc}")

    return rds_record if rds_record is not None else sb_record


def dual_delete(table: str, match_col: str, match_val: Any) -> bool:
    """Delete matching rows from AWS RDS (primary) and Supabase (backup)."""
    _validate_ident(table)
    _validate_ident(match_col)
    deleted = False

    engine = get_engine()
    if engine is not None:
        try:
            sql = text(f"DELETE FROM public.{table} WHERE {match_col} = :_match_val")
            with engine.begin() as conn:
                conn.execute(sql, {"_match_val": match_val})
            deleted = True
        except Exception as exc:
            logger.error(f"[DUAL-WRITE RDS DELETE] table={table} error={exc}")

    try:
        sb = get_supabase()
        sb.table(table).delete().eq(match_col, match_val).execute()
        deleted = True
    except Exception as exc:
        logger.error(f"[DUAL-WRITE SUPABASE DELETE] table={table} error={exc}")

    return deleted
