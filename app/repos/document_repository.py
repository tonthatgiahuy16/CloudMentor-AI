from dataclasses import dataclass
from datetime import date, datetime

from sqlalchemy import and_, func, or_
from sqlalchemy.orm import Session
from sqlalchemy.exc import IntegrityError

from app.db_models.document import Document
from app.db_models.subject import Subject

PROCESSING_STAGES = {
    "EXTRACT",
    "TRANSFORM",
    "CHUNK",
    "EMBEDDING",
    "INDEX",
}

@dataclass(frozen=True)
class DocumentReconciliationRecord:
    document_id: str
    subject_id: str
    document_status: str
    subject_status: str


class ActiveDocumentConflictError(RuntimeError):
    def __init__(self, document: Document):
        super().__init__(
            "An active document with the same content exists"
        )
        self.document = document


class DocumentRepository:

    def __init__(self, db: Session):
        self.db = db

    def get_by_id(self, document_id: str) -> Document | None:
        return (
            self.db.query(Document)
            .filter(Document.document_id == document_id)
            .first()
        )

    def attach_source_metadata(
        self,
        *,
        document_id: str,
        source_uri: str,
        content_sha256: str,
        file_size_bytes: int,
    ) -> Document:
        document = self.get_by_id(document_id)

        if document is None:
            raise RuntimeError("Document not found")

        current_metadata = (
            document.source_uri,
            document.content_sha256,
            document.file_size_bytes,
        )
        requested_metadata = (
            source_uri,
            content_sha256,
            file_size_bytes,
        )

        if current_metadata == requested_metadata:
            return document

        if document.source_uri is not None:
            raise RuntimeError(
                "Document source metadata conflict"
            )

        if (
            document.content_sha256 not in {
                None,
                content_sha256,
            }
            or document.file_size_bytes not in {
                None,
                file_size_bytes,
            }
        ):
            raise RuntimeError(
                "Document source metadata conflict"
            )

        document.source_uri = source_uri
        document.content_sha256 = content_sha256
        document.file_size_bytes = file_size_bytes

        self.db.commit()
        self.db.refresh(document)

        return document

    def replace_source_uri_if_matches(
        self,
        *,
        document_id: str,
        expected_source_uri: str,
        expected_content_sha256: str,
        expected_file_size_bytes: int,
        new_source_uri: str,
    ) -> Document:
        try:
            updated_rows = (
                self.db.query(Document)
                .filter(
                    Document.document_id
                    == document_id,
                    Document.source_uri
                    == expected_source_uri,
                    Document.content_sha256
                    == expected_content_sha256,
                    Document.file_size_bytes
                    == expected_file_size_bytes,
                )
                .update(
                    {
                        Document.source_uri: (
                            new_source_uri
                        ),
                    },
                    synchronize_session=False,
                )
            )

            if updated_rows != 1:
                raise RuntimeError(
                    "Document source changed "
                    "during migration"
                )

            self.db.commit()

        except Exception:
            self.db.rollback()
            raise

        document = self.get_by_id(document_id)

        if document is None:
            raise RuntimeError("Document not found")

        self.db.refresh(document)

        return document

    def get_visible_by_id(
        self,
        document_id: str,
    ) -> Document | None:
        return (
            self.db.query(Document)
            .join(
                Subject,
                Subject.subject_id
                == Document.subject_id,
            )
            .filter(
                Document.document_id
                == document_id,
                Document.status != "DELETED",
                Subject.status == "ACTIVE",
            )
            .first()
        )


    def get_active_by_subject_and_sha256(
        self,
        subject_id: str,
        content_sha256: str,
    ) -> Document | None:
        return (
            self.db.query(Document)
            .filter(
                Document.subject_id == subject_id,
                Document.content_sha256
                == content_sha256,
                Document.status != "DELETED",
            )
            .order_by(
                Document.uploaded_at.desc()
            )
            .first()
        )


    def list_all(self) -> list[Document]:
        return (
            self.db.query(Document)
            .order_by(
                Document.document_id.asc()
            )
            .all()
        )


    def list_active(self) -> list[Document]:
        return (
            self.db.query(Document)
            .join(
                Subject,
                Subject.subject_id
                == Document.subject_id,
            )
            .filter(
                Document.status != "DELETED",
                Subject.status == "ACTIVE",
            )
            .order_by(
                Document.uploaded_at.desc()
            )
            .all()
        )

    def list_indexed_for_active_subjects(
        self,
    ) -> list[Document]:
        return (
            self.db.query(Document)
            .join(
                Subject,
                Subject.subject_id
                == Document.subject_id,
            )
            .filter(
                Document.status == "INDEXED",
                Subject.status == "ACTIVE",
            )
            .order_by(
                Document.document_id.asc()
            )
            .all()
        )

    @staticmethod
    def _applicable(as_of: date):
        return and_(
            Document.status == "INDEXED",
            Document.effective_from.is_not(None),
            Document.effective_from <= as_of,
            or_(
                Document.effective_until.is_(None),
                Document.effective_until > as_of,
            ),
        )

    def chat_scope(self, subject_id: str, as_of: date):
        row = (
            self.db.query(
                func.count(Document.document_id),
                func.count(Document.document_id).filter(self._applicable(as_of)),
            )
            .select_from(Subject)
            .outerjoin(Document, and_(
                Document.subject_id == Subject.subject_id,
                Document.status != "DELETED",
            ))
            .filter(Subject.subject_id == subject_id, Subject.status == "ACTIVE")
            .group_by(Subject.subject_id)
            .one_or_none()
        )
        if row is None:
            return None
        return {"total_count": row[0], "applicable_count": row[1]}

    def applicable_document_dates(
        self, *, subject_id: str, as_of: date,
    ) -> dict[str, date]:
        rows = (
            self.db.query(Document.document_id, Document.effective_from)
            .join(Subject, Subject.subject_id == Document.subject_id)
            .filter(
                Document.subject_id == subject_id,
                Subject.status == "ACTIVE",
                self._applicable(as_of),
            )
            .order_by(Document.document_id.asc())
            .all()
        )
        return {row.document_id: row.effective_from for row in rows}

    def activate_policy_version(
        self,
        *,
        document_id: str,
        effective_from: date,
        supersedes_document_id: str | None = None,
    ) -> Document:
        try:
            document = (
                self.db.query(Document)
                .filter(Document.document_id == document_id)
                .with_for_update()
                .first()
            )

            if document is None:
                raise RuntimeError("Document not found")
            if document.status != "INDEXED":
                raise RuntimeError(
                    "Only indexed documents can be activated"
                )
            if document.source_uri is None:
                raise RuntimeError(
                    "Document has no retained source"
                )
            if document.indexed_chunk_count is None:
                raise RuntimeError(
                    "Document index has not been verified"
                )
            if document.effective_from is not None:
                if (
                    document.effective_from == effective_from
                    and supersedes_document_id is None
                ):
                    return document
                raise RuntimeError(
                    "Document version is already activated"
                )

            subject = (
                self.db.query(Subject)
                .filter(Subject.subject_id == document.subject_id)
                .first()
            )
            if subject is None or subject.status != "ACTIVE":
                raise RuntimeError("Subject is not active")

            replaced = None
            if supersedes_document_id is not None:
                if supersedes_document_id == document_id:
                    raise RuntimeError(
                        "A document cannot supersede itself"
                    )
                replaced = (
                    self.db.query(Document)
                    .filter(
                        Document.document_id
                        == supersedes_document_id
                    )
                    .with_for_update()
                    .first()
                )
                if replaced is None:
                    raise RuntimeError(
                        "Superseded document not found"
                    )
                if replaced.subject_id != document.subject_id:
                    raise RuntimeError(
                        "Documents must belong to the same category"
                    )
                if (
                    replaced.status != "INDEXED"
                    or replaced.effective_from is None
                ):
                    raise RuntimeError(
                        "Only an applicable indexed document can be superseded"
                    )
                if effective_from <= replaced.effective_from:
                    raise RuntimeError(
                        "Replacement must start after the existing version"
                    )
                if (
                    replaced.effective_until is not None
                    and replaced.effective_until < effective_from
                ):
                    raise RuntimeError(
                        "The selected document is not applicable on the replacement date"
                    )
                replaced.effective_until = effective_from

            document.effective_from = effective_from
            self.db.commit()
            self.db.refresh(document)
            return document
        except Exception:
            self.db.rollback()
            raise

    def list_reconciliation_records(
        self,
    ) -> list[DocumentReconciliationRecord]:
        rows = (
            self.db.query(
                Document.document_id,
                Document.subject_id,
                Document.status.label(
                    "document_status"
                ),
                Subject.status.label(
                    "subject_status"
                ),
            )
            .join(
                Subject,
                Subject.subject_id
                == Document.subject_id,
            )
            .order_by(
                Document.document_id.asc()
            )
            .all()
        )

        return [
            DocumentReconciliationRecord(
                document_id=row.document_id,
                subject_id=row.subject_id,
                document_status=(
                    row.document_status
                ),
                subject_status=(
                    row.subject_status
                ),
            )
            for row in rows
        ]


    def list_active_by_subject(
        self,
        subject_id: str,
    ) -> list[Document]:
        return (
            self.db.query(Document)
            .filter(
                Document.subject_id == subject_id,
                Document.status != "DELETED",
            )
            .order_by(
                Document.uploaded_at.desc()
            )
            .all()
        )


    def list_stale_ingestions(
        self,
        stale_before: datetime,
    ) -> list[Document]:
        return (
            self.db.query(Document)
            .filter(
                or_(
                    and_(
                        Document.status == "UPLOADED",
                        Document.uploaded_at
                        <= stale_before,
                    ),
                    and_(
                        Document.status == "PROCESSING",
                        func.coalesce(
                            Document
                            .last_processing_heartbeat_at,
                            Document
                            .last_processing_started_at,
                            Document.uploaded_at,
                        ) <= stale_before,
                    ),
                )
            )
            .order_by(
                func.coalesce(
                    Document
                    .last_processing_heartbeat_at,
                    Document
                    .last_processing_started_at,
                    Document.uploaded_at,
                ).asc()
            )
            .all()
        )


    def mark_deleted(
        self,
        document_id: str,
    ) -> Document:
        document = self.get_by_id(document_id)

        if document is None:
            raise RuntimeError("Document not found")

        if document.status == "DELETED":
            return document

        document.status = "DELETED"
        document.current_stage = None
        document.deleted_at = func.now()

        self.db.commit()
        self.db.refresh(document)

        return document


    def mark_processing(
        self,
        document_id: str,
    ) -> Document:
        document = self.get_by_id(document_id)

        if document is None:
            raise RuntimeError("Document not found")

        document.status = "PROCESSING"
        document.processing_attempt_count = (
            document.processing_attempt_count or 0
        ) + 1
        document.last_processing_started_at = (
            func.now()
        )
        document.last_processing_heartbeat_at = (
            func.now()
        )

        document.current_stage = None
        document.failed_stage = None
        document.error_message = None

        self.db.commit()
        self.db.refresh(document)

        return document


    def record_processing_heartbeat(
        self,
        document_id: str,
        stage: str,
    ) -> Document:
        if stage not in PROCESSING_STAGES:
            raise ValueError(
                "Invalid processing stage"
            )

        document = self.get_by_id(document_id)

        if document is None:
            raise RuntimeError(
                "Document not found"
            )

        if document.status != "PROCESSING":
            raise RuntimeError(
                "Document is not processing"
            )

        document.current_stage = stage
        document.last_processing_heartbeat_at = (
            func.now()
        )

        self.db.commit()
        self.db.refresh(document)

        return document


    def mark_indexed(
        self,
        document_id: str,
        indexed_chunk_count: int | None = None,
    ):
        if (
            indexed_chunk_count is not None
            and indexed_chunk_count <= 0
        ):
            raise ValueError(
                "indexed_chunk_count must be greater than zero"
            )

        document = (
            self.db.query(Document)
            .filter(Document.document_id == document_id)
            .first()
        )

        if document is None:
            raise RuntimeError("Document not found")

        document.status = "INDEXED"
        if indexed_chunk_count is not None:
            document.indexed_chunk_count = indexed_chunk_count
        document.current_stage = None
        document.failed_stage = None
        document.error_message = None
        document.indexed_at = func.now()

        self.db.commit()
        self.db.refresh(document)
        return document


    def mark_failed(
            self,
            document_id: str,
            failed_stage: str,
            error_message: str
    ):
        document = (
            self.db.query(Document)
            .filter(Document.document_id == document_id)
            .first()
        )

        if document is None:
            raise RuntimeError("Document not found")

        document.status = "FAILED"
        document.current_stage = None
        document.failed_stage = failed_stage
        document.error_message = error_message

        self.db.commit()
        self.db.refresh(document)

        return document


    def create(
        self,
        document_id: str,
        subject_id: str,
        filename: str,
        file_type: str,
        chapter: int | None,
        source_uri: str | None = None,
        content_sha256: str | None = None,
        file_size_bytes: int | None = None,
    ) -> Document:
        document = Document(
            document_id=document_id,
            subject_id=subject_id,
            filename=filename,
            file_type=file_type,
            chapter=chapter,
            status="UPLOADED",
            source_uri=source_uri,
            content_sha256=content_sha256,
            file_size_bytes=file_size_bytes,
        )

        try:
            self.db.add(document)
            self.db.commit()
            self.db.refresh(document)

        except IntegrityError as exc:
            self.db.rollback()

            if content_sha256 is None:
                raise

            existing_document = (
                self.get_active_by_subject_and_sha256(
                    subject_id=subject_id,
                    content_sha256=content_sha256,
                )
            )

            if existing_document is None:
                raise

            raise ActiveDocumentConflictError(
                existing_document
            ) from exc

        return document
