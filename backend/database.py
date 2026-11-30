"""
backend/database.py — Primary AWS RDS PostgreSQL connection pool via SQLAlchemy.
"""

import logging
from typing import Optional
from urllib.parse import quote_plus
from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import sessionmaker, Session
from backend.config import settings

logger = logging.getLogger(__name__)

_engine: Optional[Engine] = None
_SessionLocal: Optional[sessionmaker] = None


def get_rds_url() -> Optional[str]:
    """Build the PostgreSQL SQLAlchemy connection URL from settings."""
    if not settings.AWS_RDS_ENDPOINT or not settings.AWS_RDS_PASSWORD:
        return None
    user = quote_plus(settings.AWS_RDS_USER)
    password = quote_plus(settings.AWS_RDS_PASSWORD)
    host = settings.AWS_RDS_ENDPOINT
    port = settings.AWS_RDS_PORT
    dbname = settings.AWS_RDS_DB_NAME
    return f"postgresql+psycopg2://{user}:{password}@{host}:{port}/{dbname}?sslmode=require"


def get_engine() -> Optional[Engine]:
    """Lazily initialize and return the SQLAlchemy Engine for AWS RDS."""
    global _engine, _SessionLocal
    if _engine is not None:
        return _engine

    url = get_rds_url()
    if not url:
        logger.warning("[RDS] AWS_RDS_ENDPOINT or AWS_RDS_PASSWORD not configured; RDS disabled.")
        return None

    _engine = create_engine(
        url,
        pool_size=5,
        max_overflow=10,
        pool_pre_ping=True,
        pool_recycle=1800,
        connect_args={"connect_timeout": 5},
    )
    _SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=_engine)
    return _engine


def get_db_session() -> Optional[Session]:
    """Return a new SQLAlchemy Session for AWS RDS, or None if unconfigured."""
    if _SessionLocal is None:
        get_engine()
    if _SessionLocal is None:
        return None
    return _SessionLocal()


def check_rds_health() -> bool:
    """Return True if AWS RDS is reachable and responds to SELECT 1."""
    engine = get_engine()
    if engine is None:
        return False
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        return True
    except Exception as exc:
        logger.warning(f"[RDS] Health check failed: {exc}")
        return False
