"""Scanned assessment sheets: the original pages of a paper assessment, kept with the patient's session.

The text is read on the doctor's device (frontend/js/scan-worker.js), never here. The app first creates the scan
with the text of every page, then sends each page's picture on its own, because an AWS Lambda request is limited
to 6 MB. Clinical data: front-desk staff can't see it.
"""

from typing import List, Optional

from botocore.exceptions import ClientError
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status

from .. import repository
from ..config import get_settings
from ..schemas import Scan, ScanIn
from ..security import Context, require
from .patients import require_patient

router = APIRouter()

NOT_FOUND = HTTPException(status.HTTP_404_NOT_FOUND, "This scan was not found. It may have been deleted.")
BUSY = {"ProvisionedThroughputExceededException", "ThrottlingException", "RequestLimitExceeded"}


def _picture_type(data: bytes) -> str:
    """The real type, from the first bytes: what the request claims is not trusted."""
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return ""


@router.post("/{patient_id}/scans", response_model=Scan, status_code=status.HTTP_201_CREATED)
def create_scan(patient_id: str, body: ScanIn, ctx: Context = Depends(require("assessments.scan"))):
    require_patient(ctx, patient_id)
    limit = get_settings().SCAN_MAX_PAGES
    if len(body.pages) > limit:
        raise HTTPException(422, f"A scan can have up to {limit} pages.")
    scan = ctx.repo.create_scan(patient_id, body.session_number, [p.model_dump() for p in body.pages], ctx.user_id)
    ctx.audit("scan.create", "patient", patient_id, session_number=body.session_number, scan_id=scan["id"],
              pages=len(body.pages))
    return scan


@router.get("/{patient_id}/scans", response_model=List[Scan])
def list_scans(patient_id: str, session_number: Optional[int] = Query(None, ge=1, le=999),
               ctx: Context = Depends(require("assessments.view"))):
    require_patient(ctx, patient_id)
    return ctx.repo.list_scans(patient_id, session_number)


@router.put(
    "/{patient_id}/scans/{scan_id}/pages/{number}",
    status_code=status.HTTP_204_NO_CONTENT,
    openapi_extra={
        "requestBody": {"required": True, "content": {"image/*": {"schema": {"type": "string", "format": "binary"}}}}
    },
)
async def save_page(patient_id: str, scan_id: str, number: int, request: Request, ctx: Context = Depends(require("assessments.scan"))):
    """Send the picture (JPEG or WebP) as the request body. Sending the same page again replaces it."""
    s = get_settings()
    require_patient(ctx, patient_id)
    scan = ctx.repo.get_scan(patient_id, scan_id)
    if scan is None or not 1 <= number <= len(scan["pages"]):
        raise NOT_FOUND
    image = await request.body()
    if len(image) > s.SCAN_MAX_PAGE_KB * 1024:
        raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
                            f"This page is too large (limit {s.SCAN_MAX_PAGE_KB} KB).")
    kind = _picture_type(image)
    if not kind:
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "Please send a JPEG or WebP picture.")
    if not repository.hit_rate_limit(f"scan#{ctx.user_id}", s.SCAN_HOURLY_PAGES, 3600):
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Too many scanned pages this hour. Please try again later.")
    try:
        if not ctx.repo.save_scan_page(patient_id, scan_id, number, image, kind):
            raise NOT_FOUND
    except ClientError as exc:
        if exc.response["Error"]["Code"] in BUSY:  # the free database capacity is used up for a moment
            raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "The server is busy. Please try again in a minute.",
                                headers={"Retry-After": "20"}) from None
        raise
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{patient_id}/scans/{scan_id}/pages/{number}", response_class=Response,
            responses={200: {"content": {"image/jpeg": {}, "image/webp": {}}}})
def get_page(patient_id: str, scan_id: str, number: int, ctx: Context = Depends(require("assessments.view"))):
    require_patient(ctx, patient_id)
    page = ctx.repo.get_scan_page(patient_id, scan_id, number)
    if page is None:
        raise NOT_FOUND
    ctx.audit("scan.view", "patient", patient_id, scan_id=scan_id, page=number)
    return Response(page["image"], media_type=page["content_type"], headers={"Cache-Control": "private, no-store"})


@router.delete("/{patient_id}/scans/{scan_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_scan(patient_id: str, scan_id: str, ctx: Context = Depends(require("assessments.scan"))):
    """For a sheet scanned into the wrong patient or session. The assessment itself is not changed."""
    require_patient(ctx, patient_id)
    if not ctx.repo.delete_scan(patient_id, scan_id):
        raise NOT_FOUND
    ctx.audit("scan.delete", "patient", patient_id, scan_id=scan_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
