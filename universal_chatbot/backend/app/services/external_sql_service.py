import json
import logging
import re
from typing import Any, Dict, List, Optional
import httpx

from universal_chatbot.backend.app.ai.multi_provider import ai_engine
from universal_chatbot.backend.app.database.collections import get_app_connections_collection
from universal_chatbot.backend.app.schemas.tenant_schema import get_ist_now_str

logger = logging.getLogger(__name__)

# Shared HTTP client pool for low-latency external API calls
_http_client: Optional[httpx.Client] = None

FORBIDDEN_SQL_PATTERN = re.compile(
    r"\b(INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|REPLACE|EXEC|EXECUTE|GRANT|REVOKE|ATTACH|DETACH|MERGE|CALL|PRAGMA)\b",
    re.IGNORECASE,
)

# Default role-based SQL table access policy per project:
# - admin: ["*"] (unrestricted access to ALL tables in the project's SQL database)
# - worker: restricted to operational/catalog tables
# - user: restricted to customer-facing/self-service tables (row-scoped by user_id)
# - guest: restricted to public catalog tables only
DEFAULT_ROLE_TABLE_PERMISSIONS: Dict[str, List[str]] = {
    "admin": ["*"],
    "worker": ["orders", "products", "categories", "inventory", "shipments", "tasks", "shifts", "receipts"],
    "user": ["products", "categories", "orders", "invoices", "receipts", "faqs", "cart"],
    "guest": ["products", "categories", "faqs"],
}

ADMIN_ONLY_TABLE_KEYWORDS = (
    "admin", "admins", "staff", "employee", "salary", "salaries", "payroll",
    "bank", "ledger", "revenue", "tax_filing", "audit", "secret", "token",
    "password", "credential", "api_key", "system_config", "settings", "users",
)


def _get_http_client() -> httpx.Client:
    global _http_client
    if _http_client is None or _http_client.is_closed:
        _http_client = httpx.Client(
            timeout=httpx.Timeout(8.0, connect=3.0),
            limits=httpx.Limits(max_connections=50, max_keepalive_connections=20),
        )
    return _http_client


def save_external_sql_connection(
    website_id: str,
    external_sql_api_url: str,
    db_schema: str,
    api_key: Optional[str] = None,
    user_id_column: str = "user_id",
    role_table_permissions: Optional[Dict[str, List[str]]] = None,
    timeout_seconds: float = 8.0,
    is_active: bool = True,
    sql_dialect: str = "sqlserver",
) -> Dict[str, Any]:
    """Save or update an external SQL API endpoint, schema, and role-based table permissions for a project."""
    now_str = get_ist_now_str()
    normalized_perms = dict(DEFAULT_ROLE_TABLE_PERMISSIONS)
    if role_table_permissions:
        for r_key, tables in role_table_permissions.items():
            clean_r = str(r_key).strip().lower()
            if clean_r == "admin":
                normalized_perms["admin"] = [t.strip().lower() for t in tables if t and t.strip()] or ["*"]
            elif isinstance(tables, list):
                normalized_perms[clean_r] = [t.strip().lower() for t in tables if t and t.strip()]

    doc = {
        "website_id": website_id,
        "connection_type": "external_sql_api",
        "external_sql_api_url": external_sql_api_url.strip(),
        "db_schema": db_schema.strip(),
        "api_key": api_key.strip() if api_key else None,
        "user_id_column": (user_id_column or "user_id").strip(),
        "role_table_permissions": normalized_perms,
        "timeout_seconds": float(timeout_seconds or 8.0),
        "sql_dialect": (sql_dialect or "sqlserver").strip().lower(),
        "is_active": bool(is_active),
        "updated_at": now_str,
    }

    for col in (get_app_connections_collection(website_id), get_app_connections_collection()):
        if col is not None:
            col.update_one(
                {"website_id": website_id},
                {"$set": doc, "$setOnInsert": {"created_at": now_str}},
                upsert=True,
            )

    safe_doc = dict(doc)
    if safe_doc.get("api_key"):
        safe_doc["api_key"] = "***configured***"
    return safe_doc


def get_external_sql_connection(website_id: str) -> Optional[Dict[str, Any]]:
    """Fetch external SQL API connection config for a project if active."""
    for col in (get_app_connections_collection(website_id), get_app_connections_collection()):
        if col is not None:
            doc = col.find_one({"website_id": website_id}, {"_id": 0})
            if doc and doc.get("external_sql_api_url") and doc.get("is_active", True):
                return doc
    return None


def validate_read_only_sql(raw_sql: str) -> Optional[str]:
    """
    Ensure the generated SQL is strictly a single read-only SELECT query.
    Returns cleaned SQL string or None if invalid/unsafe/not needed.
    """
    if not raw_sql:
        return None
    cleaned = raw_sql.strip()
    # Strip markdown SQL fences if model wrapped output
    cleaned = re.sub(r"^```(?:sql)?\s*", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s*```$", "", cleaned).strip()

    if not cleaned or "NO_SQL_NEEDED" in cleaned.upper():
        return None

    # Disallow SQL comments
    if "--" in cleaned or "/*" in cleaned:
        logger.warning(f"Rejected SQL containing comments: {cleaned}")
        return None

    # Allow at most one trailing semicolon
    cleaned = cleaned.rstrip(";").strip()
    if ";" in cleaned:
        logger.warning(f"Rejected multi-statement SQL: {cleaned}")
        return None

    upper_sql = cleaned.upper()
    if not (upper_sql.startswith("SELECT ") or upper_sql.startswith("WITH ")):
        logger.warning(f"Rejected non-SELECT SQL: {cleaned}")
        return None

    if FORBIDDEN_SQL_PATTERN.search(cleaned):
        logger.warning(f"Rejected unsafe SQL keyword: {cleaned}")
        return None

    return f"{cleaned};"


def _extract_referenced_tables(sql_query: str) -> List[str]:
    """Extract table names referenced in FROM and JOIN clauses (excluding CTE names)."""
    cte_names = {
        m.lower()
        for m in re.findall(r"\bWITH\s+([a-zA-Z_][a-zA-Z0-9_]*)\s+AS\s*\(", sql_query, flags=re.IGNORECASE)
    }
    raw_tables = re.findall(
        r"\b(?:FROM|JOIN)\s+([`\"\[]?[a-zA-Z0-9_\.]+[`\"\]]?)",
        sql_query,
        flags=re.IGNORECASE,
    )
    tables: List[str] = []
    for tbl in raw_tables:
        clean_tbl = tbl.strip("`\"[]").split(".")[-1].lower()
        if clean_tbl and clean_tbl not in cte_names and clean_tbl not in tables:
            tables.append(clean_tbl)
    return tables


def get_allowed_tables_for_role(
    role: str,
    role_table_permissions: Optional[Dict[str, List[str]]] = None,
) -> List[str]:
    """Return allowed SQL table list for the given role (['*'] means all tables)."""
    clean_role = (role or "user").strip().lower()
    if clean_role == "admin":
        if role_table_permissions and "admin" in role_table_permissions:
            return role_table_permissions["admin"] or ["*"]
        return ["*"]

    if role_table_permissions and clean_role in role_table_permissions:
        return [t.strip().lower() for t in role_table_permissions[clean_role] if t and t.strip()]

    return DEFAULT_ROLE_TABLE_PERMISSIONS.get(clean_role, DEFAULT_ROLE_TABLE_PERMISSIONS["user"])


USER_SCOPED_TABLES = {"orders", "invoices", "receipts", "cart", "payments", "transactions"}


def validate_sql_table_access(
    sql_query: str,
    role: str = "user",
    role_table_permissions: Optional[Dict[str, List[str]]] = None,
    user_id: Optional[str] = None,
    user_id_column: str = "user_id",
) -> bool:
    """
    Enforce project SQL table access rules:
    - admin: allowed to access ALL tables in the project's SQL database.
    - worker / user / guest: restricted to allowed tables only; admin-only tables are blocked.
    - user / guest querying user-scoped tables: MUST include a WHERE/AND filter on user_id_column = user_id.
    """
    clean_role = (role or "user").strip().lower()
    allowed = get_allowed_tables_for_role(clean_role, role_table_permissions)
    if "*" in allowed and clean_role == "admin":
        return True

    referenced = _extract_referenced_tables(sql_query)
    if not referenced:
        return False

    allowed_set = {t.lower() for t in allowed}
    for tbl in referenced:
        if "*" not in allowed_set and tbl not in allowed_set:
            logger.warning(f"Blocked SQL for role='{clean_role}': table '{tbl}' not in allowed list {sorted(allowed_set)}")
            return False
        if clean_role != "admin" and any(kw in tbl for kw in ADMIN_ONLY_TABLE_KEYWORDS):
            if not (role_table_permissions and tbl in [t.lower() for t in role_table_permissions.get(clean_role, [])]):
                logger.warning(f"Blocked SQL for role='{clean_role}': admin-only table '{tbl}' restricted.")
                return False

    if clean_role not in {"admin", "worker"} and any(tbl in USER_SCOPED_TABLES for tbl in referenced):
        if not user_id:
            logger.warning(f"Blocked SQL for role='{clean_role}': user_id required for user-scoped tables {referenced}.")
            return False
        uid_col = re.escape((user_id_column or "user_id").strip())
        uid_val = re.escape(str(user_id).strip())
        uid_filter_pat = re.compile(
            rf"\b(?:WHERE|AND)\b[\s\S]*?(?:[a-zA-Z0-9_]+\.)?{uid_col}\s*=\s*['\"]?{uid_val}['\"]?",
            re.IGNORECASE,
        )
        if not uid_filter_pat.search(sql_query):
            logger.warning(f"Blocked SQL for role='{clean_role}': missing {user_id_column}='{user_id}' filter.")
            return False
    return True


def generate_safe_sql(
    user_query: str,
    db_schema: str,
    role: str = "user",
    user_id: Optional[str] = None,
    user_id_column: str = "user_id",
    role_table_permissions: Optional[Dict[str, List[str]]] = None,
    conversation_history: Optional[List[Dict[str, str]]] = None,
    sql_dialect: str = "sqlserver",
) -> Optional[str]:
    """Use the AI engine (Groq) to convert a natural-language question into a safe, role-scoped SELECT SQL query."""
    clean_role = (role or "user").strip().lower()
    allowed_tables = get_allowed_tables_for_role(clean_role, role_table_permissions)

    if clean_role == "admin" and "*" in allowed_tables:
        scope_rule = (
            "ROLE RULE (ADMIN - FULL PROJECT ACCESS): The caller is the PROJECT ADMIN. "
            "They are authorized to access ALL tables and ALL rows in this project's SQL database "
            "without user_id restrictions unless they ask about a specific user."
        )
    elif clean_role == "worker":
        allowed_str = ", ".join(allowed_tables)
        scope_rule = (
            f"ROLE RULE (WORKER - RESTRICTED TABLE ACCESS): The caller is a WORKER. "
            f"You may ONLY query these allowed tables: [{allowed_str}]. "
            "NEVER query admin, payroll, salary, bank, revenue, audit, or restricted tables. "
            "If the user asks for data from any table outside this allowed list, output exactly: NO_SQL_NEEDED"
        )
    else:
        allowed_str = ", ".join(allowed_tables)
        if not user_id:
            scope_rule = (
                f"ROLE RULE (GUEST - PUBLIC CATALOG ONLY): You may ONLY query public tables in [{allowed_str}] "
                "(e.g., products, categories, faqs). Do NOT query private user order/account tables; "
                "output NO_SQL_NEEDED if they ask for private user data."
            )
        else:
            safe_uid = str(user_id).replace("'", "''")
            scope_rule = (
                f"ROLE RULE (USER - RESTRICTED TABLE & ROW ACCESS): The caller has role='{clean_role}' and user_id='{safe_uid}'. "
                f"You may ONLY query these allowed tables: [{allowed_str}]. "
                "NEVER query admin, worker, staff, payroll, bank, audit, or restricted tables. "
                f"For ANY table containing user-specific data (orders, invoices, receipts, cart, etc.), "
                f"you MUST include `WHERE {user_id_column} = '{safe_uid}'` (or `AND {user_id_column} = '{safe_uid}'`) "
                f"so they can ONLY access their own rows. Public catalog/product tables do not need user filtering. "
                "If the user asks for data from any restricted table, output exactly: NO_SQL_NEEDED"
            )

    dialect_clean = (sql_dialect or "sqlserver").strip().lower()
    dialect_rule = (
        "4. Use SQL Server (T-SQL) syntax: use `SELECT TOP 50` on non-aggregate row queries (never use `LIMIT`).\n"
        if dialect_clean in {"sqlserver", "mssql", "tsql"}
        else f"4. Use {dialect_clean.upper()} syntax: always add `LIMIT 50` on non-aggregate row queries.\n"
    )
    system_prompt = (
        "You are an expert, ultra-fast SQL query generator.\n"
        "Given the database schema and a user question, output ONLY a single valid, read-only SQL SELECT query.\n"
        "Rules:\n"
        "1. Output ONLY the raw SQL query with NO explanation, NO markdown, and NO comments.\n"
        "2. ONLY use SELECT statements. Never use INSERT, UPDATE, DELETE, DROP, ALTER, or multiple statements.\n"
        "3. Use ONLY the table names and columns defined in the schema below AND permitted by the ROLE RULE.\n"
        f"{dialect_rule}"
        "5. If the user's message does NOT require querying the database (e.g. general greeting, policy question) "
        "or asks for a table restricted for their role, output exactly: NO_SQL_NEEDED\n\n"
        f"{scope_rule}\n\n"
        f"--- DATABASE SCHEMA ---\n{db_schema}"
    )

    try:
        sql_messages: List[Dict[str, str]] = []
        if conversation_history:
            for turn in conversation_history[-4:]:
                if isinstance(turn, dict) and turn.get("role") in {"user", "assistant"} and turn.get("content"):
                    sql_messages.append({"role": turn["role"], "content": str(turn["content"])[:300]})
        sql_messages.append({"role": "user", "content": user_query})

        res = ai_engine.generate_chat_response(
            messages=sql_messages,
            system_prompt=system_prompt,
            temperature=0.0,
            max_tokens=300,
        )
        raw_reply = res.get("reply", "")
        validated = validate_read_only_sql(raw_reply)
        if validated and not validate_sql_table_access(
            validated,
            clean_role,
            role_table_permissions,
            user_id=user_id,
            user_id_column=user_id_column,
        ):
            return None
        return validated
    except Exception as exc:
        logger.warning(f"NL-to-SQL generation failed: {exc}")
        return None


def execute_external_sql(
    conn: Dict[str, Any],
    website_id: str,
    sql_query: str,
    user_query: str,
    user_id: Optional[str] = None,
    role: str = "user",
) -> Optional[Dict[str, Any]]:
    """Send the validated SQL query to the project's external backend API URL and parse returned rows."""
    url = conn["external_sql_api_url"]
    if url.lower().startswith("dry-run"):
        return {
            "sql_query": sql_query,
            "records": [],
            "record_count": 0,
            "source_url": url,
        }
    headers: Dict[str, str] = {"Content-Type": "application/json", "Accept": "application/json"}
    if conn.get("api_key"):
        headers["Authorization"] = f"Bearer {conn['api_key']}"
        headers["X-API-Key"] = conn["api_key"]

    payload = {
        "website_id": website_id,
        "user_id": user_id,
        "role": (role or "user").lower(),
        "sql_query": sql_query,
        "question": user_query,
    }

    try:
        client = _get_http_client()
        timeout = float(conn.get("timeout_seconds") or 8.0)
        resp = client.post(url, json=payload, headers=headers, timeout=timeout)
        resp.raise_for_status()
        body = resp.json()

        # Support flexible response shapes: list, {"rows": [...]}, {"data": [...]}, {"records": [...]}, {"result": ...}
        if isinstance(body, list):
            records = body
        elif isinstance(body, dict):
            records = (
                body.get("rows")
                if isinstance(body.get("rows"), list)
                else body.get("data")
                if isinstance(body.get("data"), list)
                else body.get("records")
                if isinstance(body.get("records"), list)
                else body.get("results")
                if isinstance(body.get("results"), list)
                else [body]
            )
        else:
            records = [{"result": body}]

        return {
            "sql_query": sql_query,
            "records": records[:50],
            "record_count": len(records),
            "source_url": url,
        }
    except Exception as exc:
        logger.warning(f"External SQL API call to {url} failed: {exc}")
        return None


def query_external_project_api(
    website_id: str,
    user_query: str,
    role: str = "user",
    user_id: Optional[str] = None,
    conversation_history: Optional[List[Dict[str, str]]] = None,
) -> Optional[Dict[str, Any]]:
    """
    Full pipeline for external project databases:
      1. Look up external_sql_api_url & db_schema in app_connections.
      2. Generate a safe, role-scoped SELECT SQL query via Groq.
      3. POST the SQL query to the external developer's API URL.
      4. Return the records + executed SQL query for Groq answer synthesis.
    """
    conn = get_external_sql_connection(website_id)
    if not conn:
        return None

    db_schema = conn.get("db_schema")
    if not db_schema:
        logger.warning(f"External SQL URL configured for '{website_id}' but db_schema is empty.")
        return None

    sql_query = generate_safe_sql(
        user_query=user_query,
        db_schema=db_schema,
        role=role,
        user_id=user_id,
        user_id_column=conn.get("user_id_column") or "user_id",
        role_table_permissions=conn.get("role_table_permissions"),
        conversation_history=conversation_history,
        sql_dialect=conn.get("sql_dialect") or "sqlserver",
    )
    if not sql_query:
        return None

    return execute_external_sql(
        conn=conn,
        website_id=website_id,
        sql_query=sql_query,
        user_query=user_query,
        user_id=user_id,
        role=role,
    )
