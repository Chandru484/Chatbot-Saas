from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from universal_chatbot.backend.app.core.session_auth import require_admin
from universal_chatbot.backend.app.schemas.tenant_schema import (
    TenantCreate,
    TenantResponse,
    WebsiteCreate,
    WebsiteResponse,
)
from universal_chatbot.backend.app.services.tenant_service import (
    create_tenant,
    get_tenant_by_id,
    register_website,
    get_website_by_id,
    list_websites_for_tenant,
)
from universal_chatbot.backend.app.services.external_sql_service import (
    save_external_sql_connection,
    get_external_sql_connection,
)

router = APIRouter(prefix="/admin", tags=["Admin"], dependencies=[Depends(require_admin)])


@router.post("/tenants", response_model=TenantResponse, status_code=status.HTTP_201_CREATED, summary="Create new tenant")
def create_new_tenant(data: TenantCreate):
    """Register a new organization / tenant."""
    return create_tenant(data)


@router.get("/tenants/{tenant_id}", response_model=TenantResponse, summary="Get tenant by ID")
def get_tenant(tenant_id: str):
    """Retrieve tenant metadata."""
    t = get_tenant_by_id(tenant_id)
    if not t:
        raise HTTPException(status_code=404, detail="Tenant not found")
    return t


@router.post("/websites", response_model=WebsiteResponse, status_code=status.HTTP_201_CREATED, summary="Register new website/app")
def register_new_website(data: WebsiteCreate):
    """Register a new website or integrated application under a tenant."""
    return register_website(data)


@router.get("/websites/{website_id}", response_model=WebsiteResponse, summary="Get website configuration")
def get_website(website_id: str):
    """Retrieve website configuration and widget styling."""
    site = get_website_by_id(website_id)
    if not site:
        raise HTTPException(status_code=404, detail="Website not found")
    return site


@router.get("/tenants/{tenant_id}/websites", response_model=List[WebsiteResponse], summary="List websites for tenant")
def list_tenant_websites(tenant_id: str):
    """List all websites or applications registered under a tenant."""
    return list_websites_for_tenant(tenant_id)


@router.get("/websites/{website_id}/embed-code", summary="Generate widget integration snippet")
def get_embed_code(website_id: str, host: str = "http://localhost:8080"):
    """Generate the JavaScript snippet to embed into any HTML page or React/Vue app."""
    snippet = f"""<!-- Universal AI Chatbot Widget -->
<script
  src="{host}/widget.js"
  data-website-id="{website_id}"
  async>
</script>"""
    return {
        "website_id": website_id,
        "embed_snippet": snippet,
        "script_url": f"{host}/widget.js",
    }


class ExternalSQLConnectionRequest(BaseModel):
    external_sql_api_url: str = Field(..., description="External developer backend URL that executes read-only SQL queries")
    db_schema: str = Field(..., description="Table and column schema description for NL-to-SQL generation")
    api_key: Optional[str] = Field(None, description="Optional Bearer token / X-API-Key sent to external URL")
    user_id_column: str = Field(default="user_id", description="Column name used for row-level user isolation")
    timeout_seconds: float = Field(default=8.0, ge=1.0, le=30.0)
    is_active: bool = Field(default=True)


@router.post("/websites/{website_id}/sql-connection", summary="Configure external SQL API URL & schema for a project")
def configure_external_sql_connection(website_id: str, payload: ExternalSQLConnectionRequest):
    """Plug in any project's external SQL execution endpoint and database schema."""
    get_website_by_id(website_id)
    saved = save_external_sql_connection(
        website_id=website_id,
        external_sql_api_url=payload.external_sql_api_url,
        db_schema=payload.db_schema,
        api_key=payload.api_key,
        user_id_column=payload.user_id_column,
        timeout_seconds=payload.timeout_seconds,
        is_active=payload.is_active,
    )
    return {"status": "configured", "connection": saved}


@router.get("/websites/{website_id}/sql-connection", summary="Get external SQL API configuration for a project")
def read_external_sql_connection(website_id: str):
    """Retrieve the configured external SQL API URL and schema for a project."""
    conn = get_external_sql_connection(website_id)
    if not conn:
        raise HTTPException(status_code=404, detail="No active external SQL connection configured for this project.")
    safe_conn = dict(conn)
    if safe_conn.get("api_key"):
        safe_conn["api_key"] = "***configured***"
    return safe_conn
