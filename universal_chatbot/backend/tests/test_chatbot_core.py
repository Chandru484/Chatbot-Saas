import logging
import pytest
from unittest.mock import MagicMock, patch
from fastapi.testclient import TestClient

from universal_chatbot.backend.app.core.security import encrypt_secret, decrypt_secret, create_admin_jwt, verify_admin_jwt
from universal_chatbot.backend.app.schemas.tenant_schema import TenantCreate, WebsiteCreate
from universal_chatbot.backend.app.services.tenant_service import create_tenant, register_website
from universal_chatbot.backend.app.ai.multi_provider import MultiProviderAIEngine
from universal_chatbot.backend.app.main import app
from universal_chatbot.backend.tests.auth_helpers import session_headers


@pytest.fixture(autouse=True)
def mock_platform_mongo():
    """Mock platform MongoDB for all unit tests to prevent network I/O."""
    mock_client = MagicMock()
    mock_db = MagicMock()
    mock_client.__getitem__.return_value = mock_db
    with patch("universal_chatbot.backend.app.database.mongodb.get_mongo_client", return_value=mock_client), \
         patch("universal_chatbot.backend.app.database.mongodb.get_chatbot_db", return_value=mock_db), \
         patch("universal_chatbot.backend.app.database.indexes.ensure_indexes"):
        yield


def test_encryption_and_decryption():
    """Verify AES-256-GCM secret encryption and decryption."""
    original = "mongodb+srv://admin:SecretPass123@cluster.net"
    encrypted = encrypt_secret(original)
    assert encrypted != original
    decrypted = decrypt_secret(encrypted)
    assert decrypted == original


def test_admin_jwt_lifecycle():
    """Verify JWT token creation and verification."""
    payload = {"admin_id": "adm_123", "role": "superadmin"}
    token = create_admin_jwt(payload, expires_in_seconds=3600)
    assert isinstance(token, str)

    verified = verify_admin_jwt(token)
    assert verified is not None
    assert verified["admin_id"] == "adm_123"
    assert verified["role"] == "superadmin"


def test_tenant_and_website_registration():
    """Verify tenant and website registration logic."""
    mock_tenants = MagicMock()
    mock_websites = MagicMock()

    with patch("universal_chatbot.backend.app.database.collections.get_tenants_collection", return_value=mock_tenants), \
         patch("universal_chatbot.backend.app.database.collections.get_websites_collection", return_value=mock_websites):

        t_res = create_tenant(TenantCreate(
            name="Acme Corp",
            admin_email="admin@acme.com",
            admin_password="Password123!"
        ))
        assert t_res.tenant_id.startswith("ten_")
        assert t_res.name == "Acme Corp"
        mock_tenants.insert_one.assert_called_once()

        w_res = register_website(WebsiteCreate(
            tenant_id=t_res.tenant_id,
            name="Acme Main Portal",
            allowed_domains=["acme.com", "portal.acme.com"]
        ))
        assert w_res.website_id.startswith("acme_main_portal_")
        assert w_res.tenant_id == t_res.tenant_id
        mock_websites.insert_one.assert_called_once()


def test_ai_multi_provider_emergency_fallback():
    """Verify emergency fallback when all providers are unavailable."""
    engine = MultiProviderAIEngine()
    engine.groq_provider = MagicMock()
    engine.groq_provider.is_available.return_value = False
    engine.fallback_provider = MagicMock()
    engine.fallback_provider.is_available.return_value = False

    # English fallback
    res_en = engine.generate_chat_response([{"role": "user", "content": "Hello"}], language="en")
    assert res_en["provider"] == "emergency_fallback"
    assert "AI service is currently experiencing high demand" in res_en["reply"]

    # Tamil fallback
    res_ta = engine.generate_chat_response([{"role": "user", "content": "வணக்கம்"}], language="ta")
    assert res_ta["provider"] == "emergency_fallback"
    assert "மன்னிக்கவும்" in res_ta["reply"]


def test_health_check_endpoint():
    """Verify FastAPI /health endpoint."""
    with patch("universal_chatbot.backend.app.main.check_mongo_health", return_value={"status": "connected", "database": "chatbot_platform_db"}), \
         patch("universal_chatbot.backend.app.main.ensure_indexes"):
        client = TestClient(app)
        resp = client.get("/health")
        assert resp.status_code == 200
        data = resp.json()
        assert data["status"] == "healthy"
        assert data["service"] == "Universal AI Chatbot Platform"
        assert data["mongodb"]["status"] == "connected"


def test_widget_script_endpoint():
    """Verify FastAPI serves /widget.js."""
    with patch("universal_chatbot.backend.app.main.ensure_indexes"):
        client = TestClient(app)
        resp = client.get("/widget.js")
        assert resp.status_code == 200
        assert "attachShadow" in resp.text


def test_chat_message_endpoint(caplog):
    """Verify FastAPI /api/v1/chat/message endpoint."""
    caplog.set_level(logging.INFO, logger="universal_chatbot.backend.app.api.v1.chat_routes")
    mock_reply = {
        "reply": "Welcome to our platform! How can I help you?",
        "provider": "groq",
        "model": "llama-3.3-70b-versatile",
        "latency": 0.12,
        "tokens_used": 25,
    }

    mock_site = {
        "website_id": "site_demo",
        "tenant_id": "ten_default",
        "name": "Demo Site",
        "widget_config": {
            "bot_name": "Universal Assistant",
            "enable_tawk_to": False
        }
    }

    mock_conversation = {
        "conversation_id": "conv_test_package_test_user_123",
        "website_id": "site_demo",
        "user_id": "test_user_123",
        "message_count": 0,
        "language": "en",
    }

    with patch("universal_chatbot.backend.app.main.ensure_indexes"), \
         patch("universal_chatbot.backend.app.services.chat_orchestrator.get_website_by_id", return_value=mock_site), \
         patch("universal_chatbot.backend.app.services.chat_orchestrator.get_or_create_conversation", return_value=mock_conversation), \
         patch("universal_chatbot.backend.app.services.chat_orchestrator.get_conversation_history", return_value=[]), \
         patch("universal_chatbot.backend.app.services.chat_orchestrator.save_message_interaction", return_value="msg_test123"), \
         patch("universal_chatbot.backend.app.services.chat_orchestrator.ensure_user_record"), \
         patch("universal_chatbot.backend.app.ai.multi_provider.ai_engine.generate_chat_response", return_value=mock_reply), \
         patch("universal_chatbot.backend.app.database.collections.get_conversations_collection", return_value=MagicMock()), \
         patch("universal_chatbot.backend.app.database.collections.get_messages_collection", return_value=MagicMock()):

        client = TestClient(app)
        req_payload = {
            "project_id": "site_demo",
            "message": "Hello",
            "user_id": "test_user_123",
            "role": "user",
            "package_id": "test_package",
            "package_questions": ["Show my recent orders"],
            "language": "en"
        }
        resp = client.post("/api/v1/chat/message", json=req_payload, headers=session_headers(user_id="test_user_123"))
        assert resp.status_code == 200, resp.text
        assert "Chatbot request:" in caplog.text
        assert "message: Hello" in caplog.text
        assert "project_id: site_demo" in caplog.text
        assert "package_id: test_package" in caplog.text
        assert "role: user" in caplog.text
        assert "user_id: test_user_123" in caplog.text
        data = resp.json()
        assert data["reply"] == "Welcome to our platform! How can I help you?"
        assert data["language"] == "en"
        assert "conversation_id" in data
        request_schema = client.get("/openapi.json").json()["components"]["schemas"]["ChatMessageRequest"]["properties"]
        assert "project_id" in request_schema
        assert "page_context" not in request_schema


def test_website_action_and_tamil_voice_recognition():
    """Verify Tamil command auto-detects 'ta' language, triggers website action, and preserves is_voice."""
    mock_reply = {
        "reply": "நிச்சயமாக! சமீபத்திய அறிக்கை திரையில் காட்டப்படுகிறது.",
        "provider": "groq",
        "model": "llama-3.3-70b-versatile",
        "latency": 0.15,
        "tokens_used": 30,
    }

    mock_site = {
        "website_id": "site_demo",
        "tenant_id": "ten_default",
        "name": "Demo Site",
        "widget_config": {
            "bot_name": "Universal Assistant",
            "enable_tawk_to": False
        }
    }

    with patch("universal_chatbot.backend.app.main.ensure_indexes"), \
         patch("universal_chatbot.backend.app.services.chat_orchestrator.get_website_by_id", return_value=mock_site), \
         patch("universal_chatbot.backend.app.services.chat_orchestrator.get_or_create_conversation", return_value={"conversation_id": "conv_voice", "website_id": "site_demo", "user_id": "test_user", "message_count": 0, "language": "en"}), \
         patch("universal_chatbot.backend.app.services.chat_orchestrator.get_conversation_history", return_value=[]), \
         patch("universal_chatbot.backend.app.services.chat_orchestrator.save_message_interaction", return_value="msg_voice1"), \
         patch("universal_chatbot.backend.app.services.chat_orchestrator.ensure_user_record"), \
         patch("universal_chatbot.backend.app.ai.multi_provider.ai_engine.generate_chat_response", return_value=mock_reply), \
         patch("universal_chatbot.backend.app.database.collections.get_conversations_collection", return_value=MagicMock()), \
         patch("universal_chatbot.backend.app.database.collections.get_messages_collection", return_value=MagicMock()):

        client = TestClient(app)
        # Even if initial language was set to 'en', speaking in Tamil must auto-detect 'ta' and trigger show_latest_report
        req_payload = {
            "website_id": "site_demo",
            "message": "சமீபத்திய அறிக்கையைக் காட்டு",
            "language": "en",
            "is_voice": True,
        }
        resp = client.post("/api/v1/chat/message", json=req_payload, headers=session_headers(session_id="sess_voice"))
        assert resp.status_code == 200
        data = resp.json()
        assert data["language"] == "ta"
        assert data["is_voice"] is True
        assert data["action"] is not None
        assert data["action"]["action_type"] == "show_latest_report"
        assert data["action"]["target"] == "#outputCard"


def test_delete_and_edit_message():
    """Verify deleting and editing messages via chat routes."""
    mock_messages = MagicMock()
    mock_convs = MagicMock()

    mock_messages.find_one.return_value = {
        "message_id": "msg_test123",
        "conversation_id": "conv_test123",
        "user_message": "Original query",
        "bot_reply": "Original answer",
    }
    mock_messages.delete_one.return_value = MagicMock(deleted_count=1)
    mock_messages.update_one.return_value = MagicMock(matched_count=1)

    with patch("universal_chatbot.backend.app.database.collections.get_messages_collection", return_value=mock_messages), \
         patch("universal_chatbot.backend.app.database.collections.get_conversations_collection", return_value=mock_convs):

        client = TestClient(app)

        # 1. Edit message
        edit_resp = client.put("/api/v1/chat/messages/msg_test123", json={"message": "Updated query"}, headers=session_headers(user_id="test_user_123"))
        assert edit_resp.status_code == 200
        assert edit_resp.json()["success"] is True
        assert edit_resp.json()["updated_message"] == "Updated query"

        # 2. Delete message
        del_resp = client.delete("/api/v1/chat/messages/msg_test123", headers=session_headers(user_id="test_user_123"))
        assert del_resp.status_code == 200
        assert del_resp.json()["success"] is True
        assert del_resp.json()["message_id"] == "msg_test123"


def test_conversation_history_lifecycle():
    """Verify listing past conversations, fetching detail, and deleting conversation."""
    mock_messages = MagicMock()
    mock_convs = MagicMock()

    sample_conv = {
        "conversation_id": "conv_hist_1",
        "website_id": "site_demo",
        "session_id": "sess_abc",
        "title": "Stationery bill inquiry",
        "message_count": 4,
        "created_at": "2026-11-26 12:00:00",
        "updated_at": "2026-11-26 12:05:00",
        "status": "active",
    }
    sample_msgs = [
        {
            "message_id": "msg_1",
            "conversation_id": "conv_hist_1",
            "user_message": "What is the bill total?",
            "bot_reply": "Total is ₹500.",
            "created_at": "2026-11-26 12:00:00",
        }
    ]

    mock_cursor_convs = MagicMock()
    mock_cursor_convs.sort.return_value.limit.return_value = [sample_conv]
    mock_convs.find.return_value = mock_cursor_convs
    mock_convs.find_one.return_value = sample_conv.copy()
    mock_convs.delete_one.return_value = MagicMock(deleted_count=1)

    mock_cursor_msgs = MagicMock()
    mock_cursor_msgs.sort.return_value.limit.return_value = sample_msgs
    mock_messages.find.return_value = mock_cursor_msgs
    mock_messages.delete_many.return_value = MagicMock(deleted_count=1)

    with patch("universal_chatbot.backend.app.database.collections.get_messages_collection", return_value=mock_messages), \
         patch("universal_chatbot.backend.app.database.collections.get_conversations_collection", return_value=mock_convs):

        client = TestClient(app)

        # 1. List conversations
        list_resp = client.get("/api/v1/chat/conversations?website_id=site_demo&session_id=sess_abc", headers=session_headers(session_id="sess_abc"))
        assert list_resp.status_code == 200
        data = list_resp.json()
        assert data["count"] == 1
        assert data["conversations"][0]["conversation_id"] == "conv_hist_1"

        # 2. Get detailed conversation with messages
        detail_resp = client.get("/api/v1/chat/conversations/conv_hist_1", headers=session_headers(session_id="sess_abc"))
        assert detail_resp.status_code == 200
        detail_data = detail_resp.json()
        assert detail_data["conversation_id"] == "conv_hist_1"
        assert len(detail_data["messages"]) == 1
        assert detail_data["messages"][0]["user_message"] == "What is the bill total?"

        # 3. Delete conversation
        del_resp = client.delete("/api/v1/chat/conversations/conv_hist_1", headers=session_headers(session_id="sess_abc"))
        assert del_resp.status_code == 200
        assert del_resp.json()["success"] is True


def test_external_sql_user_id_validation_and_history():
    """Verify code-level user_id SQL scoping and conversation history forwarding."""
    from universal_chatbot.backend.app.services.external_sql_service import (
        validate_sql_table_access,
        generate_safe_sql,
    )

    # User querying user-scoped table WITHOUT WHERE user_id = ... is blocked
    assert validate_sql_table_access("SELECT * FROM orders LIMIT 50;", role="user", user_id="usr_1") is False
    # User querying user-scoped table WITH WHERE user_id = 'usr_1' is allowed
    assert validate_sql_table_access("SELECT * FROM orders WHERE user_id = 'usr_1' LIMIT 50;", role="user", user_id="usr_1") is True
    # Admin can query any table without user_id filter
    assert validate_sql_table_access("SELECT * FROM orders LIMIT 50;", role="admin") is True
    # Guest cannot query private orders table
    assert validate_sql_table_access("SELECT * FROM orders WHERE user_id = 'g1';", role="guest", user_id="g1") is False

    # Verify conversation_history is forwarded to ai_engine
    with patch("universal_chatbot.backend.app.services.external_sql_service.ai_engine.generate_chat_response") as mock_ai:
        mock_ai.return_value = {"reply": "SELECT * FROM orders WHERE user_id = 'usr_1' LIMIT 50;"}
        sql = generate_safe_sql(
            user_query="Show items for that order",
            db_schema="orders(id, user_id, total)",
            role="user",
            user_id="usr_1",
            conversation_history=[{"role": "user", "content": "Show my last order"}],
        )
        assert sql == "SELECT * FROM orders WHERE user_id = 'usr_1' LIMIT 50;"
        sent_messages = mock_ai.call_args.kwargs["messages"]
        assert len(sent_messages) == 2
        assert sent_messages[0]["content"] == "Show my last order"
        assert sent_messages[1]["content"] == "Show items for that order"


