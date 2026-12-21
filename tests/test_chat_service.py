import pytest
from app.services.chat_service import ChatService


class FakeEmbedder:
    def embed_query(self, question):
        assert question == "What is cloud computing?"
        return [0.1, 0.2]


class FakeRetriever:
    def __init__(self):
        self.subject_ids = []

    def search(
        self,
        vector,
        subject_id=None,
    ):
        assert vector == [0.1, 0.2]
        self.subject_ids.append(subject_id)

        return [
            {
                "chunk_id": "chunk-1",
                "document": "Cloud computing provides on-demand resources.",
                "metadata": {
                    "document_id": "doc-1",
                    "chunk_index": 0,
                    "source": "lesson.pdf",
                    "page": 4,
                },
                "distance": 0.12345,
            }
        ]

class FakeGenerator:
    def generate(self, question, contexts):
        assert question == "What is cloud computing?"
        assert "lesson.pdf" in contexts[0]
        return "An on-demand computing model."


def test_chat_service_orchestrates_dependencies_and_sources():

    retriever = FakeRetriever()

    service = ChatService(
        embedder=FakeEmbedder(),
        retriever=retriever,
        generator=FakeGenerator(),
    )

    result = service.ask("  What is cloud computing?  ", subject_id="subject-1")

    assert result["answer"] == "An on-demand computing model."
    assert result["question"] == "What is cloud computing?"
    assert result["sources"][0]["distance"] == 0.123
    assert result["sources"][0]["page"] == 4
    assert result["sources"][0]["excerpt"] == "Cloud computing provides on-demand resources."
    assert retriever.subject_ids == ["subject-1"]

def test_chat_service_rejects_blank_question():
    service = ChatService(
        embedder=FakeEmbedder(),
        retriever=FakeRetriever(),
        generator=FakeGenerator(),
    )

    with pytest.raises(ValueError):
        service.ask("   ")


class EmptyRetriever:
    def search(self, vector, subject_id=None):
        assert vector == [0.1, 0.2]
        return []


class GeneratorMustNotBeCalled:
    def generate(self, question, contexts):
        raise AssertionError(
            "Generator must not be called without context"
        )


def test_chat_service_does_not_generate_without_context():
    service = ChatService(
        embedder=FakeEmbedder(),
        retriever=EmptyRetriever(),
        generator=GeneratorMustNotBeCalled(),
    )

    result = service.ask(
        "What is cloud computing?"
    )

    assert result == {
        "question": "What is cloud computing?",
        "answer": (
            "Tôi không tìm thấy thông tin "
            "trong tài liệu."
        ),
        "sources": [],
    }

class RetrieverWithMissingLineage:
    def search(
        self,
        vector,
        subject_id=None,
        ):
        assert vector == [0.1, 0.2]

        return [
            {
                "chunk_id": "legacy-chunk",
                "document": "Legacy document content.",
                "metadata": {
                    "chunk_index": 0,
                    "source": "legacy.pdf",
                    "page": 1,
                },
                "distance": 0.2,
            }
        ]


def test_chat_service_ignores_chunks_without_lineage():
    service = ChatService(
        embedder=FakeEmbedder(),
        retriever=RetrieverWithMissingLineage(),
        generator=GeneratorMustNotBeCalled(),
    )

    result = service.ask(
        "What is cloud computing?"
    )

    assert result == {
        "question": "What is cloud computing?",
        "answer": (
            "Tôi không tìm thấy thông tin "
            "trong tài liệu."
        ),
        "sources": [],
    }


class RetrieverWithNonPageLocations:
    def search(
        self,
        vector,
        subject_id=None,
    ):
        assert vector == [0.1, 0.2]
        assert subject_id == "subject-1"

        return [
            {
                "chunk_id": "txt-chunk",
                "document": "Text content",
                "metadata": {
                    "document_id": "txt-document",
                    "chunk_index": 0,
                    "source": "lesson.txt",
                    "line_start": 3,
                    "line_end": 7,
                },
                "distance": 0.1,
            },
            {
                "chunk_id": "docx-chunk",
                "document": "Word content",
                "metadata": {
                    "document_id": "docx-document",
                    "chunk_index": 0,
                    "source": "lesson.docx",
                    "paragraph_start": 4,
                    "paragraph_end": 6,
                },
                "distance": 0.2,
            },
        ]


class CapturingGenerator:
    def __init__(self):
        self.contexts = None

    def generate(
        self,
        question,
        contexts,
    ):
        self.contexts = contexts
        return "Answer"


def test_chat_service_returns_format_aware_source_locations():
    generator = CapturingGenerator()

    service = ChatService(
        embedder=FakeEmbedder(),
        retriever=(
            RetrieverWithNonPageLocations()
        ),
        generator=generator,
    )

    result = service.ask(
        "What is cloud computing?",
        subject_id="subject-1",
    )

    assert result["sources"] == [
        {
            "chunk_id": "txt-chunk",
            "document_id": "txt-document",
            "effective_date": None,
            "chunk_index": 0,
            "source": "lesson.txt",
            "page": None,
            "line_range": (3, 7),
            "paragraph_range": None,
            "distance": 0.1,
            "excerpt": "Text content",
        },
        {
            "chunk_id": "docx-chunk",
            "document_id": "docx-document",
            "effective_date": None,
            "chunk_index": 0,
            "source": "lesson.docx",
            "page": None,
            "line_range": None,
            "paragraph_range": (4, 6),
            "distance": 0.2,
            "excerpt": "Word content",
        },
    ]

    assert generator.contexts is not None
    assert "Lines: 3-7" in generator.contexts[0]
    assert (
        "Paragraphs: 4-6"
        in generator.contexts[1]
    )
    assert all(
        "Page: None" not in context
        for context in generator.contexts
    )
