import hmac
from typing import Optional

from fastapi import APIRouter, Header, HTTPException, status
from pydantic import BaseModel, Field

from universal_chatbot.backend.app.core.config import chatbot_settings
from universal_chatbot.backend.app.core.session_auth import (
    create_session_token,
    normalize_role,
)
from universal_chatbot.backend.app.services.tenant_service import get_website_by_id

router = APIRouter(prefix="/auth", tags=["Session Auth"])


class SessionTokenRequest(BaseModel):
    tenant_id: str = Field(default="ten_default", description="Tenant/organisation ID")
    website_id: Optional[str] = Field(default=None, description="Project/website the session is bound to")
    user_id: Optional[str] = Field(default=None, description="Logged-in host user ID (omit for a visitor)")
    role: str = Field(default="user", description="'admin', 'worker', 'user' or 'guest'")
    session_id: Optional[str] = Field(default=None, description="Visitor session ID")
    expires_in_seconds: int = Field(default=3600, ge=60, le=86400)


def _ensure_site(website_id: Optional[str]) -> None:
    if website_id:
        # Auto-provisions the project database/website record for new sites.
        get_website_by_id(website_id)


def _demo_mode_enabled() -> bool:
    return chatbot_settings.CHATBOT_ENV.strip().lower() in ("development", "dev", "local", "test")


@router.post("/session-token", summary="Mint a signed chat session token (host backend only)")
def mint_session_token(
    payload: SessionTokenRequest,
    x_chatbot_secret: Optional[str] = Header(default=None, alias="X-Chatbot-Secret"),
):
    """Server-to-server endpoint for hosts that prefer not to sign tokens locally.

    The caller must know CHATBOT_SECRET_KEY. Browsers must never call this endpoint;
    their backend mints the token and passes it to the widget.
    """
    expected = chatbot_settings.CHATBOT_SECRET_KEY
    if not x_chatbot_secret or not hmac.compare_digest(x_chatbot_secret, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing 'X-Chatbot-Secret' header.",
        )

    role = normalize_role(payload.role)
    _ensure_site(payload.website_id)
    token = create_session_token(
        tenant_id=payload.tenant_id,
        website_id=payload.website_id,
        user_id=payload.user_id,
        role=role,
        session_id=payload.session_id,
        expires_in_seconds=payload.expires_in_seconds,
    )
    return {
        "token": token,
        "token_type": "Bearer",
        "expires_in": payload.expires_in_seconds,
        "tenant_id": payload.tenant_id,
        "website_id": payload.website_id,
        "user_id": payload.user_id,
        "role": role,
    }


@router.post(
    "/demo-session",
    summary="Development-only session token for the bundled demo pages",
)
def create_demo_session(payload: SessionTokenRequest):
    """Mint a token without the secret, for the local /demo, /sample-site and admin pages.

    Disabled unless CHATBOT_ENV is development/dev/local/test, so production deployments
    must use /auth/session-token (or sign tokens locally with CHATBOT_SECRET_KEY).
    """
    if not _demo_mode_enabled():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")

    role = normalize_role(payload.role)
    website_id = payload.website_id or "site_demo"
    user_id = payload.user_id if payload.user_id is not None else ("chatbot_admin" if role == "admin" else "demo_user")
    _ensure_site(website_id)
    token = create_session_token(
        tenant_id=payload.tenant_id,
        website_id=website_id,
        user_id=user_id,
        role=role,
        session_id=payload.session_id,
        expires_in_seconds=max(payload.expires_in_seconds, 3600),
    )
    return {
        "token": token,
        "token_type": "Bearer",
        "expires_in": max(payload.expires_in_seconds, 3600),
        "tenant_id": payload.tenant_id,
        "website_id": website_id,
        "user_id": user_id,
        "role": role,
    }
