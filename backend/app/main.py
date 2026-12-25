"""FastAPI application entry point.

Run locally:   uvicorn app.main:app --reload --port 8000   (from the backend/ folder)
AWS Lambda:    app.lambda_handler.handler
"""

import hashlib
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from . import db
from .config import ROOT_DIR, get_settings
from .routes import (
    access,
    appointments,
    auth,
    billing,
    clinic,
    clinical,
    dashboard,
    documents,
    feedback,
    monitoring,
    notices,
    patients,
    public_feedback,
    staff,
)
from .routes import ai as ai_routes
from .routes import brand as brand_routes
from .routes import recovery as recovery_routes
from .routes import scans as scan_routes
from .routes import treatment as treatment_routes
from .routes import voice as voice_routes
from .schemas import Health
from .services import ai, voice
from .treatment import llm as treatment_llm

logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s: %(message)s")
logger = logging.getLogger("drsakhi")


def init_storage() -> None:
    s = get_settings()
    if s.USE_IN_MEMORY_DB:
        db.start_in_memory_db()
    if s.APP_ENV == "local":
        if s.AUTO_CREATE_TABLE:
            db.create_table()
        if s.SEED_DEMO_DATA:
            from .seed import seed_demo_data

            seed_demo_data()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_storage()
    yield


def create_app() -> FastAPI:
    s = get_settings()
    app = FastAPI(
        title=s.APP_NAME,
        version=s.version,
        lifespan=lifespan,
        docs_url="/api/docs",
        openapi_url="/api/openapi.json",
        redoc_url=None,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=s.CORS_ORIGINS,
        allow_credentials=False,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
    )

    @app.middleware("http")
    async def security_headers(request, call_next):
        response = await call_next(request)
        h = response.headers
        h.setdefault("X-Content-Type-Options", "nosniff")
        version = getattr(request.state, "access_version", None)
        if version is not None:
            h["X-Access-Version"] = str(version)
        h.setdefault("X-Frame-Options", "DENY")
        # Reset and verify links carry one-time codes in the address: never send them on to other sites.
        h.setdefault("Referrer-Policy", "no-referrer")
        h.setdefault("Permissions-Policy", "camera=(self), geolocation=(), microphone=(self)")
        if s.APP_ENV != "local":
            h.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
        path = request.url.path
        if path.startswith("/api/auth"):
            h["Cache-Control"] = "no-store"
        elif not path.startswith("/api/") and (path in ("/", "/app", "/app/") or path.endswith((".html", ".js", ".css"))):
            # Pages, scripts and styles: always ask the server first (a cheap 304 when nothing changed), so a
            # phone never keeps showing an old login screen from its cache after an update.
            h["Cache-Control"] = "no-cache"
        return response

    app.include_router(auth.router, prefix="/api/auth", tags=["Auth"])
    app.include_router(patients.router, prefix="/api/patients", tags=["Patients"])
    app.include_router(clinical.router, prefix="/api/patients", tags=["Clinical records"])
    app.include_router(voice_routes.router, prefix="/api/patients", tags=["Voice assessments"])
    app.include_router(scan_routes.router, prefix="/api/patients", tags=["Scanned assessments"])
    app.include_router(appointments.router, prefix="/api/appointments", tags=["Appointments"])
    app.include_router(dashboard.router, prefix="/api/dashboard", tags=["Dashboard"])
    app.include_router(clinic.router, prefix="/api/clinic", tags=["Clinic profile"])
    app.include_router(staff.router, prefix="/api/staff", tags=["Staff profile"])
    app.include_router(access.router, prefix="/api/access", tags=["Staff access"])
    app.include_router(brand_routes.router, prefix="/api/clinic/brand", tags=["Clinic look"])
    app.include_router(ai_routes.router, prefix="/api/ai", tags=["AI assistant"])
    app.include_router(treatment_routes.router, prefix="/api/treatment", tags=["AI treatment planning"])
    app.include_router(recovery_routes.router, prefix="/api/recovery", tags=["Recovery and notes"])
    app.include_router(feedback.router, prefix="/api/feedback", tags=["Patient feedback"])
    app.include_router(monitoring.router, prefix="/api/monitoring", tags=["Staff and patient monitoring"])
    app.include_router(public_feedback.router)
    app.include_router(notices.router, prefix="/api/notifications", tags=["Notifications"])
    app.include_router(billing.router, prefix="/api/billing", tags=["Billing"])
    app.include_router(documents.router, prefix="/api/documents", tags=["PDF and Invoice Design"])

    @app.get("/api/health", response_model=Health, tags=["System"])
    def health():
        error = db.check_health()
        return {
            "status": "ok" if error is None else "degraded",
            "version": s.version,
            "environment": s.APP_ENV,
            "database": "connected" if error is None else "unreachable",
            "ai_enabled": ai.is_enabled(),
            "voice_enabled": voice.is_enabled(),
            "treatment_ai_enabled": treatment_llm.enabled(),
        }

    # The Android app's screens (the original mobile web app in frontend/), shown in its WebView.
    mobile_dir = ROOT_DIR / "frontend"
    if (mobile_dir / "index.html").exists():
        # The Lambda function URL can drop the trailing slash of /app/, so answer both spellings here.
        @app.get("/app", include_in_schema=False)
        @app.get("/app/", include_in_schema=False)
        def mobile_index(request: Request):
            path = mobile_dir / "index.html"
            st = path.stat()
            etag = '"' + hashlib.md5(f"{st.st_mtime}-{st.st_size}".encode()).hexdigest() + '"'  # noqa: S324
            # Answer "nothing changed" cheaply (the page is marked no-cache, so phones ask every time).
            if request.headers.get("if-none-match") == etag:
                return Response(status_code=304, headers={"ETag": etag})
            return FileResponse(path, headers={"ETag": etag})

        app.mount("/app", StaticFiles(directory=mobile_dir, html=True), name="mobile-app")

    # Serve the built React app (npm run build in web/) so one port serves everything,
    # which is also what the Android app's WebView loads.
    web_dist = ROOT_DIR / "web" / "dist"
    if s.SERVE_WEB and (web_dist / "index.html").exists():
        app.mount("/assets", StaticFiles(directory=web_dist / "assets"), name="assets")

        @app.get("/{path:path}", include_in_schema=False)
        def spa(path: str):
            # One sign-in for everyone: the website's front door is the same app the Android app shows.
            if path in ("", "login", "signup") and (mobile_dir / "index.html").exists():
                return RedirectResponse("/app/", status_code=307)
            file = (web_dist / path).resolve()
            if path and file.is_file() and web_dist.resolve() in file.parents:
                return FileResponse(file)
            return FileResponse(web_dist / "index.html")

    return app


app = create_app()
