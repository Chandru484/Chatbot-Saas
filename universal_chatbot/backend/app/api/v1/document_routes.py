import os
from typing import Any, Optional, List
from fastapi import APIRouter, Depends, File, Form, UploadFile, HTTPException, status
from pydantic import BaseModel

from universal_chatbot.backend.app.core.session_auth import (
    SessionClaims,
    enforce_website,
    get_session_claims,
    require_admin,
)
from universal_chatbot.backend.app.services.conversation_service import get_conversation_detail
from universal_chatbot.backend.app.services.rag_service import rag_service
from universal_chatbot.backend.app.services.tenant_service import get_website_by_id
from universal_chatbot.backend.app.database.collections import get_user_documents_collection

router = APIRouter(prefix="/documents", tags=["Documents & RAG"])

MAX_FILE_SIZE = 15 * 1024 * 1024  # 15 MB


def _ensure_conversation_access(conversation_id: str, website_id: str, claims: SessionClaims) -> None:
    """Reject attachments to a conversation owned by a different user/session."""
    if claims.is_admin:
        return
    detail: Any = get_conversation_detail(conversation_id, website_id=website_id)
    if not isinstance(detail, dict):
        return
    owner = detail.get("user_id")
    session = detail.get("session_id")
    if owner and claims.user_id and owner != claims.user_id:
        raise HTTPException(status_code=403, detail="This conversation belongs to another user.")
    if not owner and not claims.user_id and session and claims.session_id and session != claims.session_id:
        raise HTTPException(status_code=403, detail="This conversation belongs to another session.")


class DocumentUploadResponse(BaseModel):
    document_id: str
    filename: str
    chunk_count: int
    total_chars: int
    is_user_document: bool
    status: str
    message: str


@router.post("/upload", response_model=DocumentUploadResponse, summary="Upload user document for Q&A")
async def upload_document(
    file: UploadFile = File(...),
    website_id: str = Form(...),
    conversation_id: Optional[str] = Form(None),
    session_id: Optional[str] = Form(None),
    claims: SessionClaims = Depends(get_session_claims),
):
    """
    Upload a document (PDF, TXT, CSV, MD, JSON) to enable grounded Q&A
    within the current chat session.
    """
    # 1. Bind the upload to the project/user in the signed token
    site_id = enforce_website(claims, website_id)
    site = get_website_by_id(site_id)
    tenant_id = site.get("tenant_id", "ten_default") if site else "ten_default"
    if conversation_id:
        _ensure_conversation_access(conversation_id, site_id, claims)
    if claims.session_id:
        session_id = claims.session_id

    # 2. Read and validate file content
    content = await file.read()
    if len(content) > MAX_FILE_SIZE:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail="File size exceeds maximum limit of 15MB.",
        )
    if not content:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file is empty.",
        )

    # 3. Ingest and chunk through RAG service
    try:
        result = rag_service.ingest_document(
            tenant_id=tenant_id,
            website_id=site_id,
            filename=file.filename or "uploaded_file",
            file_bytes=content,
            source_type="user_upload",
            conversation_id=conversation_id,
            session_id=session_id,
            user_id=claims.user_id,
        )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail=f"Failed to process document: {str(exc)}",
        )

    return DocumentUploadResponse(
        document_id=result["source_id"],
        filename=result["filename"],
        chunk_count=result["chunk_count"],
        total_chars=result["total_chars"],
        is_user_document=result["is_user_document"],
        status="processed",
        message=f"Document '{result['filename']}' indexed into {result['chunk_count']} chunks. You can now ask questions about it.",
    )


@router.get("/conversation/{conversation_id}", summary="List documents attached to a conversation")
def list_conversation_documents(
    conversation_id: str,
    claims: SessionClaims = Depends(get_session_claims),
):
    """Retrieve all uploaded documents associated with this conversation ID."""
    site_id = enforce_website(claims, None)
    _ensure_conversation_access(conversation_id, site_id, claims)
    user_docs_col = get_user_documents_collection(website_id=site_id)
    if user_docs_col is None:
        return {"documents": []}
    docs = list(user_docs_col.find({"conversation_id": conversation_id}, {"_id": 0}))
    return {"conversation_id": conversation_id, "documents": docs, "count": len(docs)}


@router.get("/project/{website_id}", summary="List project knowledge base documents")
def list_project_knowledge(
    website_id: str,
    claims: SessionClaims = Depends(require_admin),
):
    """Retrieve all permanent knowledge base documents uploaded for this project."""
    site_id = enforce_website(claims, website_id)
    docs = rag_service.list_knowledge_documents(site_id)
    return {"website_id": site_id, "documents": docs, "count": len(docs)}


@router.delete("/{document_id}", summary="Delete knowledge base document")
def delete_document(
    document_id: str,
    website_id: Optional[str] = None,
    claims: SessionClaims = Depends(require_admin),
):
    """Remove a knowledge base document and all its indexed chunks from MongoDB."""
    site_id = enforce_website(claims, website_id) if (website_id or claims.website_id) else None
    success = rag_service.delete_document(document_id, website_id=site_id)
    if not success:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Document '{document_id}' not found or already deleted."
        )
    return {"document_id": document_id, "status": "deleted", "message": "Document and all chunks deleted successfully."}
