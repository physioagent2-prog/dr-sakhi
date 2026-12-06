"""
backend/s3_client.py — AWS S3 helper for Move Better Physiotherapy Clinic media/audio.
"""

import logging
from typing import Optional
import boto3
from botocore.exceptions import ClientError
from backend.config import settings

logger = logging.getLogger(__name__)

_s3_client = None


def get_s3_client():
    """Return a cached boto3 S3 client."""
    global _s3_client
    if _s3_client is None:
        kwargs = {"region_name": settings.AWS_REGION}
        if settings.AWS_ACCESS_KEY_ID and settings.AWS_SECRET_ACCESS_KEY:
            kwargs["aws_access_key_id"] = settings.AWS_ACCESS_KEY_ID
            kwargs["aws_secret_access_key"] = settings.AWS_SECRET_ACCESS_KEY
        _s3_client = boto3.client("s3", **kwargs)
    return _s3_client


def upload_bytes(key: str, data: bytes, content_type: str = "application/octet-stream") -> Optional[str]:
    """Upload raw bytes to the configured S3 bucket. Returns the S3 key on success."""
    try:
        client = get_s3_client()
        client.put_object(
            Bucket=settings.AWS_S3_BUCKET_NAME,
            Key=key,
            Body=data,
            ContentType=content_type,
        )
        return key
    except ClientError as exc:
        logger.error(f"[S3 UPLOAD ERROR] key={key} error={exc}")
        return None


def generate_presigned_url(key: str, expires_in: int = 3600) -> Optional[str]:
    """Generate a presigned GET URL for an S3 object."""
    try:
        client = get_s3_client()
        return client.generate_presigned_url(
            "get_object",
            Params={"Bucket": settings.AWS_S3_BUCKET_NAME, "Key": key},
            ExpiresIn=expires_in,
        )
    except ClientError as exc:
        logger.error(f"[S3 PRESIGN ERROR] key={key} error={exc}")
        return None
