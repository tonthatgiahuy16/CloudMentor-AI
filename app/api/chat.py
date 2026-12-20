from datetime import date
from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
    Request,
    status,
)
from functools import lru_cache
from app.api.documents import get_document_repository
from app.core.date_utils import get_current_business_date
from app.api.deps import require_authenticated
from app.core.rate_limit import enforce_chat_rate_limit
from app.llm.exceptions import (
    LLMProviderError,
    LLMProviderUnavailableError,
)
from app.schemas.chat import ChatRequest, ChatResponse, ChatScope

from app.core.database import SessionLocal
from app.repos.document_repository import DocumentRepository
from app.repos.subject_repository import (
    SubjectRepository,
)


router = APIRouter(
    prefix="/chat",
    tags=["Chat"],
)


class ApplicableDocumentResolver:
    """Resolve applicable documents with a short-lived DB session."""

    def applicable_document_dates(
        self,
        *,
        subject_id: str,
        as_of,
    ) -> dict[str, date]:
        db = SessionLocal()
        try:
            return DocumentRepository(db).applicable_document_dates(
                subject_id=subject_id,
                as_of=as_of,
            )
        finally:
            db.close()


@lru_cache
def get_chat_service():
    from app.services.chat_service import ChatService

    service = ChatService()
    service.document_repo = ApplicableDocumentResolver()
    return service


def get_chat_subject_repository():
    db = SessionLocal()

    try:
        yield SubjectRepository(db)
    finally:
        db.close()


@router.get("/scope", response_model=ChatScope)
def chat_scope(
    subject_id: str,
    _=Depends(require_authenticated),
    document_repo=Depends(get_document_repository),
):
    scope = document_repo.chat_scope(subject_id, get_current_business_date())
    if scope is None:
        raise HTTPException(status_code=404, detail="Active subject not found")
    return scope


@router.post(
    "/",
    response_model=ChatResponse,
)
def chat(
    request: ChatRequest,
    http_request: Request,
    chat_service=Depends(get_chat_service),
    subject_repo=Depends(
        get_chat_subject_repository
    ),
    _=Depends(require_authenticated),
):

    enforce_chat_rate_limit(http_request)

    subject = subject_repo.get_by_id(
        request.subject_id
    )

    if subject is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Subject not found",
        )

    if subject.status != "ACTIVE":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Subject is not active",
        )

    try:
        return chat_service.ask(
            request.question,
            subject_id=request.subject_id,
            as_of=request.as_of,
        )
    except LLMProviderUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="LLM provider request failed",
        ) from exc
    except LLMProviderError as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="LLM provider request failed",
        ) from exc
