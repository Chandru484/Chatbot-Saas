import logging
import re
from typing import Optional, Set
from pymongo import MongoClient
from pymongo.database import Database

from universal_chatbot.backend.app.core.config import chatbot_settings

logger = logging.getLogger(__name__)

_client: Optional[MongoClient] = None
_initialized_project_dbs: Set[str] = set()

PROJECT_COLLECTIONS = [
    "websites",
    "users",
    "admins",
    "visitor_sessions",
    "conversations",
    "messages",
    "knowledge_sources",
    "document_chunks",
    "user_documents",
    "app_connections",
    "support_handoffs",
    "analytics_events",
    "orders",
    "questions",
]


def get_mongo_client() -> Optional[MongoClient]:
    """Retrieve or initialize singleton MongoClient for the Chatbot Platform."""
    global _client
    if _client is None:
        try:
            _client = MongoClient(
                chatbot_settings.CHATBOT_MONGODB_URI,
                serverSelectionTimeoutMS=chatbot_settings.CHATBOT_MONGODB_TIMEOUT_MS,
                connectTimeoutMS=chatbot_settings.CHATBOT_MONGODB_TIMEOUT_MS,
                socketTimeoutMS=chatbot_settings.CHATBOT_MONGODB_TIMEOUT_MS * 2,
            )
        except Exception as exc:
            logger.error(f"Failed to initialize Chatbot Platform MongoDB client: {exc}")
            return None
    return _client


def get_chatbot_db() -> Optional[Database]:
    """Get the primary Chatbot Platform MongoDB database."""
    client = get_mongo_client()
    if client is None:
        return None
    return client[chatbot_settings.CHATBOT_MONGODB_DB_NAME]


def get_project_db(project_id: Optional[str] = None) -> Optional[Database]:
    """
    Get or create an isolated, dedicated MongoDB database for a specific project/website.
    Each website/project gets its OWN distinct database in MongoDB:
    e.g. 'project_apex_portal_db', 'project_site_demo_db', etc.
    When a new project/website ID is encountered, all required collections and the
    website metadata record are automatically provisioned.
    """
    client = get_mongo_client()
    if client is None:
        return None
    if not project_id:
        return client[chatbot_settings.CHATBOT_MONGODB_DB_NAME]
    clean_id = re.sub(r"[^\w\-]", "_", str(project_id).strip().lower()).strip("_")
    if not clean_id:
        return client[chatbot_settings.CHATBOT_MONGODB_DB_NAME]
    db_name = f"project_{clean_id}_db"
    db = client[db_name]

    if db_name not in _initialized_project_dbs:
        _initialized_project_dbs.add(db_name)
        try:
            existing = set(db.list_collection_names())
            for coll in PROJECT_COLLECTIONS:
                if coll not in existing:
                    db.create_collection(coll)
                    logger.info(f"Created collection '{coll}' in project DB '{db_name}'.")

            # Auto-create website metadata record inside the project's own websites collection
            if db["websites"].count_documents({"website_id": project_id}, limit=1) == 0:
                from universal_chatbot.backend.app.schemas.tenant_schema import get_ist_now_str
                display_name = f"{clean_id.replace('_', ' ').title()} Project"
                db["websites"].insert_one({
                    "website_id": project_id,
                    "name": display_name,
                    "db_name": db_name,
                    "status": "active",
                    "created_at": get_ist_now_str(),
                })
        except Exception as exc:
            logger.warning(f"Failed to provision collections for project DB '{db_name}': {exc}")

    return db


def check_mongo_health() -> dict:
    """Diagnostic ping check for Chatbot Platform database."""
    try:
        client = get_mongo_client()
        if client is None:
            return {"status": "unreachable", "error": "Client not initialized"}
        client.admin.command("ping")
        return {
            "status": "connected",
            "database": chatbot_settings.CHATBOT_MONGODB_DB_NAME,
        }
    except Exception as exc:
        return {"status": "disconnected", "error": str(exc)}
