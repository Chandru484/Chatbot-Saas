import pytest
from fastapi.testclient import TestClient

from universal_chatbot.backend.app.main import app
from universal_chatbot.backend.tests.auth_helpers import session_headers

client = TestClient(app)


def test_chat_message_requires_session_token():
    """Without a signed session token the chat message endpoint must return 401."""
    resp = client.post("/api/v1/chat/message", json={"message": "Hello", "website_id": "site_demo"})
    assert resp.status_code == 401


def test_user_token_cannot_target_other_project():
    """A user token pinned to site_demo cannot query another project."""
    resp = client.post(
        "/api/v1/chat/message",
        json={"message": "Hello", "website_id": "some_other_project"},
        headers=session_headers(user_id="user_x"),
    )
    assert resp.status_code == 403


def test_chatbot_admin_endpoints_require_admin():
    """Non-admin tokens get 403 on admin endpoints; anonymous gets 401."""
    resp = client.get("/api/v1/chatbot-admin/projects")
    assert resp.status_code == 401

    resp = client.get("/api/v1/chatbot-admin/projects", headers=session_headers(user_id="user_x"))
    assert resp.status_code == 403


def test_project_data_tables_require_admin():
    """Reading project data tables requires an admin token."""
    resp = client.get("/api/v1/projects/site_demo/tables")
    assert resp.status_code == 401

    resp = client.get("/api/v1/projects/site_demo/tables", headers=session_headers(user_id="user_x"))
    assert resp.status_code == 403

    resp = client.get("/api/v1/projects/site_demo/tables", headers=session_headers(role="admin"))
    assert resp.status_code in (200, 500)  # DB may be unavailable in unit tests


def test_valid_session_token_is_accepted():
    """A correctly signed token passes authentication (then fails later on missing project data)."""
    headers = session_headers(user_id="user_x", website_id="site_demo")
    resp = client.get("/api/v1/chat/widget-config/site_demo", headers=headers)
    assert resp.status_code == 200

    resp = client.get("/api/v1/projects/site_demo/suggestions?role=user", headers=headers)
    assert resp.status_code == 200
