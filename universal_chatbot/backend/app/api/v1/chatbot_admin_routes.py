import re
from typing import List, Optional, Dict, Any
from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from universal_chatbot.backend.app.core.session_auth import (
    SessionClaims,
    enforce_website,
    get_session_claims,
    require_admin,
)
from universal_chatbot.backend.app.database.collections import get_websites_collection
from universal_chatbot.backend.app.schemas.package_schema import (
    CandidateLoginSessionRequest,
    CandidateLoginSessionResponse,
    ChatbotAdminQuestionsUpdate,
)
from universal_chatbot.backend.app.services.package_service import package_service
from universal_chatbot.backend.app.services.tenant_service import get_website_by_id

router = APIRouter(prefix="/chatbot-admin", tags=["Chatbot Project Admin Portal"])


@router.post(
    "/login-session",
    response_model=CandidateLoginSessionResponse,
    summary="Coworker Login-Session API: Transmits candidate ID, role, project_id, and dynamic package questions"
)
def handle_candidate_login_session(
    payload: CandidateLoginSessionRequest,
    claims: SessionClaims = Depends(get_session_claims),
):
    """
    Called by your coworker's backend whenever an admin, worker, or user logs in.
    Transmits:
      - project_id
      - admin_id OR user_id OR worker_id
      - role ('admin', 'worker', 'user')
      - package_questions: List of questions for this session
    The chatbot automatically records the candidate and stores the questions in MongoDB.
    Non-admin callers may only register their own identity/role from the signed token.
    """
    try:
        payload.project_id = enforce_website(claims, payload.project_id)
        if not claims.is_admin:
            payload.role = claims.role
            payload.admin_id = claims.user_id if claims.is_admin else None
            payload.worker_id = claims.user_id if claims.role == "worker" else None
            payload.user_id = claims.user_id if claims.role in ("user", "guest") else None
        return package_service.process_login_session(payload)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to process candidate login session: {str(exc)}"
        )


@router.get(
    "/projects",
    summary="Chatbot Admin: List all projects across the platform"
)
def list_projects(claims: SessionClaims = Depends(require_admin)):
    """Returns all projects registered in the Chatbot platform."""
    try:
        return {"projects": package_service.list_all_active_projects()}
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to list projects: {str(exc)}"
        )


@router.get(
    "/projects/{project_id}/questions",
    summary="Chatbot Admin: View all question packages for a project (Admin, Worker, User)"
)
def get_project_questions(
    project_id: str,
    claims: SessionClaims = Depends(require_admin),
):
    """
    Chatbot Admin endpoint to inspect current question packages for all 3 candidate types.
    """
    try:
        return package_service.get_project_all_packages(project_id)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to load project questions: {str(exc)}"
        )


@router.put(
    "/projects/{project_id}/questions",
    summary="Chatbot Admin: Modify/edit questions for any role in any project"
)
def modify_project_questions(
    project_id: str,
    payload: ChatbotAdminQuestionsUpdate,
    claims: SessionClaims = Depends(require_admin),
):
    """
    Chatbot Admin endpoint to update, add, or customize the questions for any role.
    Changes take effect immediately for that project's candidates.
    """
    try:
        return package_service.admin_modify_questions(project_id, payload)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to update questions: {str(exc)}"
        )


class WidgetThemeUpdate(BaseModel):
    primary_color: str = Field(..., min_length=4, max_length=20)
    secondary_color: Optional[str] = Field(default=None, max_length=20)
    bot_name: Optional[str] = Field(default=None, max_length=80)


@router.put(
    "/projects/{project_id}/theme",
    summary="Chatbot Admin: Update chatbot widget colors and branding"
)
def update_project_theme(
    project_id: str,
    payload: WidgetThemeUpdate,
    claims: SessionClaims = Depends(require_admin),
):
    """Update primary/secondary colors and bot display name for a project's widget."""
    hex_re = re.compile(r"^#[0-9a-fA-F]{3,8}$")
    primary = payload.primary_color.strip()
    if not hex_re.match(primary):
        raise HTTPException(status_code=400, detail="primary_color must be a valid hex color (e.g. #2563eb).")
    secondary = (payload.secondary_color or "").strip() or primary
    if not hex_re.match(secondary):
        raise HTTPException(status_code=400, detail="secondary_color must be a valid hex color.")

    get_website_by_id(project_id)
    websites_col = get_websites_collection()
    if websites_col is None:
        raise HTTPException(status_code=503, detail="Database unavailable.")

    updates: Dict[str, Any] = {
        "widget_config.primary_color": primary,
        "widget_config.secondary_color": secondary,
    }
    if payload.bot_name and payload.bot_name.strip():
        updates["widget_config.bot_name"] = payload.bot_name.strip()

    websites_col.update_one({"website_id": project_id}, {"$set": updates}, upsert=True)
    site = websites_col.find_one({"website_id": project_id}, {"_id": 0}) or {}
    return {"status": "success", "website_id": project_id, "widget_config": site.get("widget_config", {})}


@router.get(
    "/projects/{project_id}/data",
    summary="Chatbot Admin: Inspect project candidates, conversations, and data activity"
)
def get_project_data_overview(
    project_id: str,
    claims: SessionClaims = Depends(require_admin),
):
    """
    Chatbot Admin endpoint to view candidates and activity in any project.
    """
    try:
        return package_service.get_project_data_overview(project_id)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to load project data: {str(exc)}"
        )
