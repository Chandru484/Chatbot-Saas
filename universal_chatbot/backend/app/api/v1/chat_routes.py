import logging
import re
from typing import Any, Dict, List, Optional
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Header, Query, status
from universal_chatbot.backend.app.schemas.chat_schema import (
    ChatMessageRequest,
    ChatMessageResponse,
    EditMessageRequest,
    ChatInitRequest,
    ChatInitResponse,
)
from universal_chatbot.backend.app.core.session_auth import (
    SessionClaims,
    enforce_website,
    get_session_claims,
)
from universal_chatbot.backend.app.database.collections import get_messages_collection
from universal_chatbot.backend.app.services.chat_orchestrator import chat_orchestrator
from universal_chatbot.backend.app.services.conversation_service import (
    get_conversation_detail,
    get_conversation_history,
    list_user_conversations,
    delete_conversation,
    delete_message,
    update_user_message,
)
from universal_chatbot.backend.app.services.tenant_service import get_website_by_id
from universal_chatbot.backend.app.services.package_service import package_service
from universal_chatbot.backend.app.services.voice_service import prewarm_tts_cache

router = APIRouter(prefix="/chat", tags=["Chat"])
logger = logging.getLogger(__name__)


def _ensure_conversation_access(detail: Any, claims: SessionClaims) -> None:
    """Reject access to a conversation owned by another user or visitor session."""
    if claims.is_admin or not isinstance(detail, dict):
        return
    owner = detail.get("user_id")
    session = detail.get("session_id")
    if owner and claims.user_id and owner != claims.user_id:
        raise HTTPException(status_code=403, detail="This conversation belongs to another user.")
    if owner and not claims.user_id:
        raise HTTPException(status_code=403, detail="This conversation belongs to a signed-in user.")
    if not owner and session and claims.session_id and session != claims.session_id:
        raise HTTPException(status_code=403, detail="This conversation belongs to another session.")


def _ensure_message_access(message_id: str, claims: SessionClaims) -> None:
    """Reject edits/deletes of messages that belong to another user's conversation."""
    if claims.is_admin:
        return
    messages = get_messages_collection(website_id=claims.website_id)
    if messages is None:
        return
    msg = messages.find_one({"message_id": message_id}, {"conversation_id": 1})
    if not isinstance(msg, dict):
        return
    conv_id = msg.get("conversation_id")
    if not conv_id:
        return
    detail = get_conversation_detail(conv_id, website_id=claims.website_id)
    _ensure_conversation_access(detail, claims)


@router.post("/message", response_model=ChatMessageResponse, summary="Send message to AI Chatbot")
def send_chat_message(
    request: ChatMessageRequest,
    background_tasks: BackgroundTasks,
    website_id: Optional[str] = Query(None, description="Optional project/website ID from URL query"),
    project_id: Optional[str] = Query(None, description="Optional project/website ID from URL query"),
    package_id: Optional[str] = Query(None, description="Optional package identifier from URL query"),
    claims: SessionClaims = Depends(get_session_claims),
):
    """Process a user question, orchestrate retrieval and AI response, and persist conversation."""
    try:
        # Identity, role and project scope come from the signed token only.
        requested_site = project_id or website_id or request.project_id or request.website_id
        request.website_id = enforce_website(claims, requested_site)
        request.project_id = request.website_id
        request.role = claims.role
        request.user_id = claims.user_id
        request.admin_id = claims.user_id if claims.is_admin else None
        if claims.session_id:
            request.session_id = claims.session_id

        # Auto-provision project database, collections, and website record if new
        get_website_by_id(request.website_id)

        # Sanitize and normalize language to supported codes ('en', 'ta')
        if not request.language:
            request.language = "en"
        elif str(request.language).lower().startswith("ta"):
            request.language = "ta"
        else:
            request.language = "en"

        if package_id and not request.package_id:
            request.package_id = package_id

        effective_user_id = claims.user_id or claims.session_id

        if effective_user_id:
            try:
                package_service.record_candidate(
                    project_id=request.website_id,
                    role=request.role or "user",
                    candidate_id=effective_user_id,
                )
            except Exception:
                pass

        logger.info(
            "Chatbot request:\n"
            "  message: %s\n"
            "  project_id: %s\n"
            "  package_id: %s\n"
            "  role: %s\n"
            "  user_id: %s",
            request.message,
            request.website_id,
            request.package_id,
            request.role,
            effective_user_id,
        )
        response = chat_orchestrator.process_message(request, verified_user_id=effective_user_id)
        # Pre-synthesize and warm audio cache in background immediately
        if response and response.reply:
            background_tasks.add_task(prewarm_tts_cache, response.reply, response.language)
        return response
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Chatbot failed to process message: {str(exc)}"
        )


@router.post("/init", response_model=ChatInitResponse, summary="Initialize or resume chat session on widget open")
def init_chat_session(
    payload: ChatInitRequest,
    claims: SessionClaims = Depends(get_session_claims),
):
    """
    Called when a user opens/clicks the chatbot widget.
    1. Identifies user_id, package_id, role, website_id from the signed token.
    2. Builds deterministic conversation_id = conv_{package_id}_{user_id}.
    3. Finds if the user is new or has already made conversations.
    4. Auto-records candidate profile in MongoDB collection.
    5. Returns conversation status, history visibility flag, messages, and role suggestions.
    """
    target_site = enforce_website(claims, payload.website_id or payload.project_id)
    # Auto-provision project database, collections, and website record if new
    get_website_by_id(target_site)
    target_uid = claims.user_id
    target_role = claims.role
    if claims.session_id:
        payload.session_id = claims.session_id

    target_pkg = payload.package_id or "default_pkg"

    # Auto-record candidate in the role's collection if user logged in
    if target_uid:
        try:
            package_service.record_candidate(
                project_id=target_site,
                role=target_role,
                candidate_id=target_uid,
                name=payload.name,
                email=payload.email,
            )
        except Exception:
            pass

    # Build deterministic conversation_id
    if target_uid:
        clean_pkg = re.sub(r"[^\w\-]", "_", str(target_pkg).strip())
        clean_uid = re.sub(r"[^\w\-]", "_", str(target_uid).strip())
        conv_id = f"conv_{clean_pkg}_{clean_uid}"
    else:
        clean_sess = re.sub(r"[^\w\-]", "_", str(payload.session_id or "visitor").strip())
        conv_id = f"conv_guest_{clean_sess}"

    # Check for past conversation messages
    has_history = False
    is_new_user = True
    messages: List[Dict[str, Any]] = []

    detail = get_conversation_detail(conv_id, website_id=target_site)
    if detail and detail.get("messages") and len(detail["messages"]) > 0:
        has_history = True
        is_new_user = False
        messages = detail["messages"]
    elif target_uid:
        past_convs = list_user_conversations(website_id=target_site, user_id=target_uid, limit=5)
        if past_convs and len(past_convs) > 0:
            has_history = True
            is_new_user = False
            first_conv_id = past_convs[0].get("conversation_id")
            if first_conv_id:
                past_detail = get_conversation_detail(first_conv_id, website_id=target_site)
                if past_detail and past_detail.get("messages") and len(past_detail["messages"]) > 0:
                    messages = past_detail["messages"]
                    conv_id = first_conv_id

    # If frontend supplied package_questions on init, save them and use them as suggestions
    cleaned_pkg_qs: List[str] = []
    if payload.package_questions:
        cleaned_pkg_qs = [q.strip() for q in payload.package_questions if q and q.strip()]
        if cleaned_pkg_qs:
            try:
                from universal_chatbot.backend.app.schemas.package_schema import PackagedQuestionsCreate
                package_service.save_package(PackagedQuestionsCreate(
                    project_id=target_site,
                    role=target_role,
                    package_name=f"{target_role.capitalize()} Package ({target_pkg})",
                    questions=cleaned_pkg_qs,
                    target_user_id=target_uid,
                ))
            except Exception:
                pass

    # Fetch role suggested questions
    sugg = package_service.get_candidate_suggestions(
        project_id=target_site,
        role=target_role,
        candidate_id=target_uid,
    )

    final_questions = cleaned_pkg_qs if cleaned_pkg_qs else (sugg.suggested_questions if sugg else [])

    return ChatInitResponse(
        status="success",
        website_id=target_site,
        user_id=target_uid,
        role=target_role,
        package_id=target_pkg,
        conversation_id=conv_id,
        is_new_user=is_new_user,
        has_history=has_history,
        message_count=len(messages),
        messages=messages,
        suggested_questions=final_questions,
        package_name=sugg.package_name if sugg else None,
    )


@router.get("/history", summary="Get conversation history by package_id and user_id")
def get_history_by_package_and_user(
    package_id: str = Query(..., description="Package identifier (e.g. 'pkg_basic')"),
    user_id: Optional[str] = Query(None, description="Logged in user ID"),
    admin_id: Optional[str] = Query(None, description="Logged in admin ID"),
    website_id: str = Query("site_demo", description="Website / project identifier"),
    limit: int = Query(50, ge=1, le=200, description="Max messages to retrieve"),
    claims: SessionClaims = Depends(get_session_claims),
):
    """
    Retrieve past conversation messages for a specific user and package combination.
    When a user re-opens the chatbot with the same user_id and package_id, this endpoint
    returns their previous chat history so it can be restored and displayed.
    """
    target_site = enforce_website(claims, website_id)
    target_uid = claims.user_id
    if not target_uid:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Conversation history requires a signed-in user.",
        )

    clean_pkg = re.sub(r"[^\w\-]", "_", str(package_id).strip())
    clean_uid = re.sub(r"[^\w\-]", "_", str(target_uid).strip())
    conv_id = f"conv_{clean_pkg}_{clean_uid}"

    detail = get_conversation_detail(conv_id, website_id=target_site)
    if detail:
        _ensure_conversation_access(detail, claims)
        detail["package_id"] = package_id
        detail["user_id"] = target_uid
        return detail

    return {
        "conversation_id": conv_id,
        "website_id": target_site,
        "package_id": package_id,
        "user_id": target_uid,
        "title": "New Conversation",
        "messages": [],
        "count": 0,
    }


@router.get("/conversations", summary="List past conversations for user or session")
def list_conversations(
    website_id: Optional[str] = Query(None, description="Website identifier"),
    project_id: Optional[str] = Query(None, description="Project identifier"),
    user_id: Optional[str] = Query(None, description="Optional logged in user ID"),
    session_id: Optional[str] = Query(None, description="Visitor session ID"),
    limit: int = Query(30, ge=1, le=100, description="Max conversations to return"),
    claims: SessionClaims = Depends(get_session_claims),
):
    """List previous conversation sessions for the visitor/user."""
    target_site = enforce_website(claims, website_id or project_id)
    convs = list_user_conversations(
        website_id=target_site,
        user_id=claims.user_id,
        session_id=claims.session_id,
        limit=limit,
    )
    return {
        "website_id": target_site,
        "conversations": convs,
        "count": len(convs),
    }


@router.get("/conversations/{conversation_id}", summary="Get conversation history")
def get_chat_history(
    conversation_id: str,
    website_id: Optional[str] = Query(None, description="Optional website ID for project database routing"),
    limit: int = 50,
    claims: SessionClaims = Depends(get_session_claims),
):
    """Retrieve full structured message history for a conversation ID."""
    target_site = enforce_website(claims, website_id)
    detail = get_conversation_detail(conversation_id, website_id=target_site)
    if detail:
        _ensure_conversation_access(detail, claims)
        return detail

    # Fallback to LLM formatted history if metadata document missing
    history = get_conversation_history(conversation_id, limit=limit, website_id=target_site)
    return {
        "conversation_id": conversation_id,
        "title": "Conversation",
        "messages": history,
        "count": len(history),
    }


@router.delete("/conversations/{conversation_id}", summary="Delete an entire conversation")
def remove_conversation(
    conversation_id: str,
    website_id: Optional[str] = Query(None, description="Optional website ID for project database routing"),
    claims: SessionClaims = Depends(get_session_claims),
):
    """Delete a conversation and all its messages."""
    target_site = enforce_website(claims, website_id)
    detail = get_conversation_detail(conversation_id, website_id=target_site)
    _ensure_conversation_access(detail, claims)
    success = delete_conversation(conversation_id, website_id=target_site)
    if not success:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Conversation '{conversation_id}' not found."
        )
    return {"success": True, "conversation_id": conversation_id}



@router.get("/widget-config/{website_id}", summary="Get widget public configuration")
def get_widget_configuration(website_id: str):
    """Retrieve branding, theme, languages, and settings for the embeddable widget."""
    site = get_website_by_id(website_id)
    if not site:
        # Return fallback configuration
        return {
            "website_id": website_id,
            "bot_name": "Assistant",
            "primary_color": "#2563eb",
            "welcome_message_en": "Hello! How can I assist you today?",
            "welcome_message_ta": "வணக்கம்! சொல்லுங்க, உங்களுக்கு நான் எப்படி உதவலாம்?",
            "default_language": "en",
            "available_languages": ["en", "ta"],
            "allow_file_uploads": True,
            "allow_voice_input": True,
            "allow_speech_output": True,
            "enable_tawk_to": False,
        }
    return {
        "website_id": website_id,
        **site.get("widget_config", {})
    }


@router.delete("/messages/{message_id}", summary="Delete message from chat history")
def delete_chat_message(
    message_id: str,
    claims: SessionClaims = Depends(get_session_claims),
):
    """Delete a specific message interaction from MongoDB conversation history."""
    _ensure_message_access(message_id, claims)
    success = delete_message(message_id)
    if not success:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Message '{message_id}' not found or already deleted."
        )
    return {"success": True, "message_id": message_id}


@router.put("/messages/{message_id}", summary="Edit existing user message")
def edit_chat_message(
    message_id: str,
    request: EditMessageRequest,
    claims: SessionClaims = Depends(get_session_claims),
):
    """Edit the user's prompt text in an existing message interaction."""
    _ensure_message_access(message_id, claims)
    success = update_user_message(message_id, request.message)
    if not success:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Message '{message_id}' not found."
        )
    return {"success": True, "message_id": message_id, "updated_message": request.message}
