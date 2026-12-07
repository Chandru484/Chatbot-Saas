import os
from contextlib import asynccontextmanager
from pathlib import Path
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from universal_chatbot.backend.app.core.config import chatbot_settings
from universal_chatbot.backend.app.core.session_auth import create_session_token
from universal_chatbot.backend.app.database.mongodb import check_mongo_health
from universal_chatbot.backend.app.database.indexes import ensure_indexes
from universal_chatbot.backend.app.api.v1.chat_routes import router as chat_router
from universal_chatbot.backend.app.api.v1.admin_routes import router as admin_router
from universal_chatbot.backend.app.api.v1.document_routes import router as document_router
from universal_chatbot.backend.app.api.v1.voice_routes import router as voice_router
from universal_chatbot.backend.app.api.v1.package_routes import router as package_router
from universal_chatbot.backend.app.api.v1.chatbot_admin_routes import router as chatbot_admin_router
from universal_chatbot.backend.app.api.v1.project_data_routes import router as project_data_router
from universal_chatbot.backend.app.api.v1.auth_routes import router as auth_router


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Startup and shutdown lifecycle."""
    # Build platform MongoDB indexes on startup
    ensure_indexes()
    yield


app = FastAPI(
    title="Universal AI Chatbot Platform",
    description=(
        "Standalone, reusable, multilingual AI Chatbot platform supporting "
        "website knowledge, user document Q&A, external database retrieval, "
        "Tamil & English languages, voice synthesis, and Tawk.to human handoff."
    ),
    version="1.0.0",
    lifespan=lifespan,
)

# CORS configuration
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# API v1 routers
app.include_router(chat_router, prefix="/api/v1")
app.include_router(admin_router, prefix="/api/v1")
app.include_router(document_router, prefix="/api/v1")
app.include_router(voice_router, prefix="/api/v1")
app.include_router(package_router, prefix="/api/v1")
app.include_router(chatbot_admin_router, prefix="/api/v1")
app.include_router(project_data_router, prefix="/api/v1")
app.include_router(auth_router, prefix="/api/v1")


@app.get("/health", summary="Platform Health Check")
def health_check():
    """Diagnostic health check verifying API and MongoDB status."""
    return {
        "status": "healthy",
        "service": "Universal AI Chatbot Platform",
        "version": "1.0.0",
        "mongodb": check_mongo_health(),
        "ai_keys_configured": len(chatbot_settings.get_groq_keys()),
        "fallback_provider": chatbot_settings.CHATBOT_FALLBACK_PROVIDER,
    }


# Widget JS static route
WIDGET_PATH = Path(__file__).resolve().parent.parent.parent / "widget" / "widget.js"


@app.get("/widget.js", include_in_schema=False)
def serve_widget_script():
    """Serve the standalone embeddable JavaScript chatbot widget."""
    if WIDGET_PATH.exists():
        return FileResponse(
            WIDGET_PATH,
            media_type="application/javascript",
            headers={"Cache-Control": "no-store, no-cache, must-revalidate, max-age=0"},
        )
    return JSONResponse(status_code=404, content={"detail": "Widget script not built yet."})


# Demo page
DEMO_PATH = Path(__file__).resolve().parent.parent.parent / "widget" / "index.html"
CHATBOT_ADMIN_PATH = Path(__file__).resolve().parent.parent.parent.parent / "chatbot_admin.html"
SAMPLE_SITE_PATH = Path(__file__).resolve().parent.parent.parent.parent / "sample_website" / "index.html"


def _page_with_session_token(
    path: Path,
    role: str,
    user_id: str,
    website_id,
    label: str,
) -> HTMLResponse:
    """Serve a bundled demo page with a short-lived signed session token injected."""
    html = path.read_text(encoding="utf-8")
    token = create_session_token(
        tenant_id="ten_default",
        website_id=website_id,
        user_id=user_id,
        role=role,
        expires_in_seconds=86400,
    )
    script = f'<script>window.__CHATBOT_SESSION_TOKEN__ = "{token}";</script>'
    if "</head>" in html:
        html = html.replace("</head>", f"  {script}\n</head>", 1)
    else:
        html = f"{script}\n{html}"
    return HTMLResponse(content=html, media_type="text/html", headers={"X-Chatbot-Page": label})


@app.get("/demo", include_in_schema=False)
def serve_demo_page():
    """Serve demo page illustrating widget embedded on an external website."""
    if DEMO_PATH.exists():
        return _page_with_session_token(
            DEMO_PATH, role="user", user_id="demo_user", website_id="site_demo", label="demo"
        )
    return JSONResponse(status_code=404, content={"detail": "Demo page not found."})


@app.get("/sample-site", include_in_schema=False)
def serve_sample_website():
    """Serve the independent sample website testing user/admin login with embedded chatbot widget."""
    if SAMPLE_SITE_PATH.exists():
        return _page_with_session_token(
            SAMPLE_SITE_PATH, role="user", user_id="usr_priya_101", website_id="apex_portal", label="sample-site"
        )
    return JSONResponse(status_code=404, content={"detail": "sample_website/index.html not found."})


@app.get("/chatbot-admin", include_in_schema=False)
def serve_chatbot_admin():
    """Serve the multi-project Chatbot Admin Dashboard."""
    if CHATBOT_ADMIN_PATH.exists():
        return _page_with_session_token(
            CHATBOT_ADMIN_PATH, role="admin", user_id="chatbot_admin", website_id=None, label="chatbot-admin"
        )
    return JSONResponse(status_code=404, content={"detail": "chatbot_admin.html not found."})
