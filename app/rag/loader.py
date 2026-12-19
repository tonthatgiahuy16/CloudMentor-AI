from io import BytesIO
from typing import List

from app.rag.pdf_blocks import read_pdf_pages

from app.core.logger import logger
from app.models.document import Document
from app.rag.docx_blocks import body_paragraphs
from docx import Document as WordDocument
from zipfile import BadZipFile

from docx.opc.exceptions import (
    PackageNotFoundError,
)


def read_docx_paragraphs(source) -> list[str]:
    try:
        word_document = WordDocument(source)
    except (
        BadZipFile,
        PackageNotFoundError,
    ) as exc:
        raise ValueError(
            "DOCX file is not valid"
        ) from exc

    paragraphs = body_paragraphs(word_document)

    if not paragraphs or not any(
        paragraph.strip()
        for paragraph in paragraphs
    ):
        raise ValueError(
            "DOCX file is empty"
        )

    return paragraphs

class PDFLoader:
    """Read PDF bytes into page-level documents."""

    def load(
        self,
        source_data: bytes,
        *,
        filename: str,
        document_id: str,
        subject_id: str,
    ) -> List[Document]:
        if not filename.lower().endswith(".pdf"):
            raise ValueError(
                f"Expected a PDF file: {filename}"
            )

        logger.info(
            "Loading PDF: %s",
            filename,
        )

        documents = [
            Document(
                document_id=document_id,
                subject_id=subject_id,
                page=page_number,
                source=filename,
                text=page_text,
            )
            for page_number, page_text in enumerate(
                read_pdf_pages(source_data),
                start=1,
            )
        ]

        logger.info(
            "Loaded %s pages from %s",
            len(documents),
            filename,
        )

        return documents


class TextLoader:
    """Read UTF-8 TXT bytes with line-level lineage."""

    def load(
        self,
        source_data: bytes,
        *,
        filename: str,
        document_id: str,
        subject_id: str,
    ) -> List[Document]:
        if not filename.lower().endswith(".txt"):
            raise ValueError(
                f"Expected a TXT file: {filename}"
            )

        logger.info(
            "Loading TXT: %s",
            filename,
        )

        try:
            text = source_data.decode("utf-8")
        except UnicodeDecodeError as exc:
            raise ValueError(
                "TXT file is not valid UTF-8: "
                f"{filename}"
            ) from exc

        lines = text.splitlines()

        if not lines or not any(
            line.strip()
            for line in lines
        ):
            raise ValueError(
                f"TXT file is empty: {filename}"
            )

        normalized_text = "\n".join(lines)

        document = Document(
            document_id=document_id,
            subject_id=subject_id,
            source=filename,
            text=normalized_text,
            line_range=(1, len(lines)),
        )

        logger.info(
            "Loaded %s lines from %s",
            len(lines),
            filename,
        )

        return [document]


class DOCXLoader:
    """Read DOCX bytes with paragraph-level lineage."""

    def load(
        self,
        source_data: bytes,
        *,
        filename: str,
        document_id: str,
        subject_id: str,
    ) -> List[Document]:
        if not filename.lower().endswith(".docx"):
            raise ValueError(
                f"Expected a DOCX file: {filename}"
            )

        logger.info(
            "Loading DOCX: %s",
            filename,
        )

        paragraphs = read_docx_paragraphs(
            BytesIO(source_data)
        )

        document = Document(
            document_id=document_id,
            subject_id=subject_id,
            source=filename,
            text="\n".join(paragraphs),
            paragraph_range=(
                1,
                len(paragraphs),
            ),
        )

        logger.info(
            "Loaded %s paragraphs from %s",
            len(paragraphs),
            filename,
        )

        return [document]
