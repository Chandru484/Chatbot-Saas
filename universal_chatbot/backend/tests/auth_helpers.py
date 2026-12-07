from typing import Optional

from universal_chatbot.backend.app.core.session_auth import create_session_token


def session_headers(
    role: str = "user",
    user_id: Optional[str] = "test_user",
    website_id: Optional[str] = "site_demo",
    session_id: Optional[str] = None,
    tenant_id: str = "ten_default",
) -> dict:
    """Authorization header carrying a valid signed chat session token."""
    token = create_session_token(
        tenant_id=tenant_id,
        website_id=website_id,
        user_id=user_id,
        role=role,
        session_id=session_id,
    )
    return {"Authorization": f"Bearer {token}"}
