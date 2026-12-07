"""Signed chat-session tokens and FastAPI authorisation dependencies.

Every widget/API request must carry a token minted by (or on behalf of) the host
application. Identity (user_id, role) and project scope (website_id) are read only
from the verified token, never from the request body or query string.
"""

from dataclasses import dataclass
from typing import Any, Dict, Optional

from fastapi import Depends, Header, HTTPException, status

from universal_chatbot.backend.app.core.config import chatbot_settings
from universal_chatbot.backend.app.core.security import (
    create_admin_jwt,
    verify_integration_token,
)

VALID_ROLES = ("admin", "worker", "user", "guest")


def _clean_id(value: Any) -> Optional[str]:
    if value is None:
        return None
    text = str(value).strip()
    return text or None


def normalize_role(role: Optional[str]) -> str:
    clean = (_clean_id(role) or "user").lower()
    return clean if clean in VALID_ROLES else "user"


def create_session_token(
    tenant_id: str = "ten_default",
    website_id: Optional[str] = None,
    user_id: Optional[str] = None,
    role: str = "user",
    session_id: Optional[str] = None,
    expires_in_seconds: int = 3600,
    extra: Optional[Dict[str, Any]] = None,
) -> str:
    """Mint an HS256-signed chat session token for a visitor or logged-in host user."""
    payload: Dict[str, Any] = {
        "typ": "chat_session",
        "tenant_id": _clean_id(tenant_id) or "ten_default",
        "website_id": _clean_id(website_id),
        "user_id": _clean_id(user_id),
        "role": normalize_role(role),
        "session_id": _clean_id(session_id),
    }
    if extra:
        payload.update(extra)
    return create_admin_jwt(payload, expires_in_seconds=expires_in_seconds)


@dataclass
class SessionClaims:
    """Verified identity and scope carried by a chat session token."""

    tenant_id: str
    website_id: Optional[str]
    user_id: Optional[str]
    role: str
    session_id: Optional[str]

    @property
    def is_admin(self) -> bool:
        return self.role == "admin"

    @property
    def effective_user_id(self) -> Optional[str]:
        return self.user_id

    def enforces_website(self) -> bool:
        return not self.is_admin


def _read_token(authorization: Optional[str], x_chatbot_token: Optional[str]) -> Optional[str]:
    if x_chatbot_token and x_chatbot_token.strip():
        return x_chatbot_token.strip()
    if authorization and authorization.strip():
        value = authorization.strip()
        if value.lower().startswith("bearer "):
            return value[7:].strip() or None
        return value
    return None


def get_session_claims(
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
    x_chatbot_token: Optional[str] = Header(default=None, alias="X-Chatbot-Token"),
) -> SessionClaims:
    """FastAPI dependency: verify the bearer token and return its claims."""
    token = _read_token(authorization, x_chatbot_token)
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=(
                "Missing chat session token. The host application must mint one and send "
                "'Authorization: Bearer <token>'."
            ),
            headers={"WWW-Authenticate": "Bearer"},
        )

    claims = verify_integration_token(token, chatbot_settings.CHATBOT_SECRET_KEY)
    if not isinstance(claims, dict):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired chat session token.",
            headers={"WWW-Authenticate": "Bearer"},
        )

    website_id = _clean_id(claims.get("website_id") or claims.get("project_id"))
    role = normalize_role(claims.get("role"))
    if not website_id and role != "admin":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Session token is not bound to a website/project.",
        )

    return SessionClaims(
        tenant_id=_clean_id(claims.get("tenant_id")) or "ten_default",
        website_id=website_id,
        user_id=_clean_id(claims.get("user_id")),
        role=role,
        session_id=_clean_id(claims.get("session_id")),
    )


def require_admin(claims: SessionClaims = Depends(get_session_claims)) -> SessionClaims:
    """FastAPI dependency: require an admin-role session token."""
    if not claims.is_admin:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Admin role required for this endpoint.",
        )
    return claims


def enforce_website(claims: SessionClaims, requested_website_id: Optional[str]) -> str:
    """Return the effective project for this request, rejecting cross-project access.

    Admins are tenant-scoped and may target any project; every other role is pinned to
    the website_id inside its signed token.
    """
    requested = _clean_id(requested_website_id)
    if claims.is_admin:
        return requested or claims.website_id or "site_demo"
    if requested and requested != claims.website_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Session token is not valid for project '{requested}'.",
        )
    return claims.website_id or "site_demo"
