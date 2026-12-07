from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status

from universal_chatbot.backend.app.core.session_auth import (
    VALID_ROLES,
    SessionClaims,
    enforce_website,
    get_session_claims,
    require_admin,
)
from universal_chatbot.backend.app.schemas.package_schema import (
    PackagedQuestionsCreate,
    PackagedQuestionsResponse,
    CandidateSuggestionsResponse,
    RoleType,
)
from universal_chatbot.backend.app.services.package_service import package_service

router = APIRouter(prefix="/projects", tags=["Project Packages & RBAC Suggestions"])


@router.post(
    "/{project_id}/packages",
    response_model=PackagedQuestionsResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Push package of role-specific questions for a project (Coworker API)"
)
def upload_packaged_questions(
    project_id: str,
    payload: PackagedQuestionsCreate,
    claims: SessionClaims = Depends(require_admin),
):
    """
    Called by your coworker's backend to push a package of (e.g. 10) questions
    tailored to a specific candidate type ('admin', 'worker', or 'user').
    Stored in a dedicated separate MongoDB collection for that role and project.
    """
    project_id = enforce_website(claims, project_id)
    if payload.project_id != project_id:
        payload.project_id = project_id

    try:
        return package_service.save_package(payload)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to store question package: {str(exc)}"
        )


@router.get(
    "/{project_id}/suggestions",
    response_model=CandidateSuggestionsResponse,
    summary="Get interactive suggested questions for logged-in candidate (Widget API)"
)
def get_candidate_suggestions(
    project_id: str,
    role: str = Query("user", description="Logged-in candidate type: 'admin', 'worker', or 'user'"),
    candidate_id: Optional[str] = Query(None, description="Optional admin_id, worker_id, or user_id"),
    claims: SessionClaims = Depends(get_session_claims),
):
    """
    Called by the chatbot widget when a user logs in.
    Returns the exact questions for the caller's verified role so the widget can display them
    as 1-click interactive suggestion chips. Only admins may inspect another role's package.
    """
    try:
        target_site = enforce_website(claims, project_id)
        clean_role = claims.role
        if claims.is_admin:
            requested_role = (role or "").strip().lower()
            if requested_role in VALID_ROLES:
                clean_role = requested_role
        target_candidate = claims.user_id if not claims.is_admin else candidate_id
        return package_service.get_candidate_suggestions(
            project_id=target_site,
            role=clean_role,
            candidate_id=target_candidate,
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to fetch suggestions: {str(exc)}"
        )
