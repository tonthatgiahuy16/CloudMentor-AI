from datetime import date
from uuid import uuid4

import pytest
from sqlalchemy.exc import IntegrityError

from app.db_models.document import Document
from app.db_models.subject import Subject
from app.repos.quiz_repository import QuizRepository
from app.services.quiz_authoring_service import (
    QuizAuthoringService,
)


def make_service(db_session):
    return QuizAuthoringService(QuizRepository(db_session))


def make_draft_quiz(service, subject_id):
    return service.create_quiz(
        subject_id=subject_id,
        title="Cloud Security",
    )


def add_valid_question(
    service,
    quiz_id,
    *,
    source_document_id,
    correct_first=True,
):
    return service.add_question(
        quiz_id=quiz_id,
        prompt="IAM là gì?",
        options=[
            {
                "text": "Identity and Access Management",
                "is_correct": correct_first,
            },
            {
                "text": "Infrastructure as a Service",
                "is_correct": not correct_first,
            },
        ],
        source_document_id=source_document_id,
        source_document_version=None,
    )


def test_create_quiz_returns_summary(
    quiz_db_session,
    quiz_subject,
):
    service = make_service(quiz_db_session)

    result = make_draft_quiz(
        service,
        quiz_subject.subject_id,
    )

    assert result["status"] == "DRAFT"
    assert result["subject_id"] == quiz_subject.subject_id
    assert result["title"] == "Cloud Security"
    assert result["question_count"] == 0


def test_add_question_persists_options_without_answer_key(
    quiz_db_session,
    quiz_subject,
    quiz_document,
):
    service = make_service(quiz_db_session)
    quiz = make_draft_quiz(service, quiz_subject.subject_id)

    result = add_valid_question(
        service,
        quiz["quiz_id"],
        source_document_id=quiz_document.document_id,
    )

    assert result["position"] == 0
    assert result["source_document_id"] == quiz_document.document_id
    assert result["source_document_version"] == quiz_document.document_id
    assert len(result["options"]) == 2
    assert all(
        "is_correct" not in option
        for option in result["options"]
    )


def test_add_question_assigns_incrementing_positions(
    quiz_db_session,
    quiz_subject,
    quiz_document,
):
    service = make_service(quiz_db_session)
    quiz = make_draft_quiz(service, quiz_subject.subject_id)

    first = add_valid_question(
        service,
        quiz["quiz_id"],
        source_document_id=quiz_document.document_id,
    )
    second = add_valid_question(
        service,
        quiz["quiz_id"],
        source_document_id=quiz_document.document_id,
    )

    assert first["position"] == 0
    assert second["position"] == 1


def test_add_question_rolls_back_question_when_an_option_fails(
    quiz_db_session,
    quiz_subject,
    quiz_document,
):
    service = make_service(quiz_db_session)
    quiz = make_draft_quiz(service, quiz_subject.subject_id)

    with pytest.raises(IntegrityError):
        service.add_question(
            quiz_id=quiz["quiz_id"],
            prompt="Câu hỏi lỗi",
            options=[
                {"text": "Đúng", "is_correct": True},
                {"text": None, "is_correct": False},
            ],
            source_document_id=quiz_document.document_id,
        )

    quiz_db_session.rollback()
    assert service.quiz_repo.count_questions(quiz["quiz_id"]) == 0


def test_add_question_rejects_unverified_source_version(
    quiz_db_session,
    quiz_subject,
    quiz_document,
):
    service = make_service(quiz_db_session)
    quiz = make_draft_quiz(service, quiz_subject.subject_id)

    with pytest.raises(RuntimeError, match="Source version does not match"):
        service.add_question(
            quiz_id=quiz["quiz_id"],
            prompt="Nguồn nào?",
            options=[
                {"text": "A", "is_correct": True},
                {"text": "B", "is_correct": False},
            ],
            source_document_id=quiz_document.document_id,
            source_document_version="v99",
        )

    assert service.quiz_repo.count_questions(quiz["quiz_id"]) == 0


def test_add_question_records_source_document_identity(
    quiz_db_session,
    quiz_subject,
    quiz_document,
):
    quiz_document.effective_from = date(2025, 1, 2)
    quiz_db_session.commit()
    service = make_service(quiz_db_session)
    quiz = make_draft_quiz(service, quiz_subject.subject_id)

    question = service.add_question(
        quiz_id=quiz["quiz_id"],
        prompt="Nguồn nào?",
        options=[
            {"text": "A", "is_correct": True},
            {"text": "B", "is_correct": False},
        ],
        source_document_id=quiz_document.document_id,
    )

    assert question["source_document_version"] == quiz_document.document_id


def test_publish_rejects_legacy_unverified_source_version(
    quiz_db_session,
    quiz_subject,
    quiz_document,
):
    service = make_service(quiz_db_session)
    quiz = make_draft_quiz(service, quiz_subject.subject_id)
    question = service.add_question(
        quiz_id=quiz["quiz_id"],
        prompt="Nguồn nào?",
        options=[
            {"text": "A", "is_correct": True},
            {"text": "B", "is_correct": False},
        ],
        source_document_id=quiz_document.document_id,
    )
    stored_question = service.quiz_repo.get_questions(quiz["quiz_id"])[0]
    assert stored_question.question_id == question["question_id"]
    stored_question.source_document_version = "v99"
    quiz_db_session.commit()

    with pytest.raises(RuntimeError, match="Source version does not match"):
        service.publish_quiz(quiz["quiz_id"])

    assert service.quiz_repo.get_quiz(quiz["quiz_id"]).status == "DRAFT"


def test_add_question_rejects_missing_quiz(
    quiz_db_session,
):
    service = make_service(quiz_db_session)

    with pytest.raises(
        RuntimeError,
        match="Quiz not found",
    ):
        add_valid_question(
            service,
            "missing-quiz",
            source_document_id=str(uuid4()),
        )


def test_add_question_rejects_published_quiz(
    quiz_db_session,
    quiz_subject,
    quiz_document,
):
    service = make_service(quiz_db_session)
    quiz = make_draft_quiz(service, quiz_subject.subject_id)
    add_valid_question(
        service,
        quiz["quiz_id"],
        source_document_id=quiz_document.document_id,
    )
    service.publish_quiz(quiz["quiz_id"])

    with pytest.raises(
        RuntimeError,
        match="Only draft quizzes can be edited",
    ):
        add_valid_question(
            service,
            quiz["quiz_id"],
            source_document_id=quiz_document.document_id,
        )


def test_add_question_rejects_multiple_correct_options(
    quiz_db_session,
    quiz_subject,
):
    service = make_service(quiz_db_session)
    quiz = make_draft_quiz(service, quiz_subject.subject_id)

    with pytest.raises(
        RuntimeError,
        match="exactly one correct option",
    ):
        service.add_question(
            quiz_id=quiz["quiz_id"],
            prompt="IAM là gì?",
            options=[
                {"text": "A", "is_correct": True},
                {"text": "B", "is_correct": True},
            ],
        )


def test_publish_requires_at_least_one_question(
    quiz_db_session,
    quiz_subject,
):
    service = make_service(quiz_db_session)
    quiz = make_draft_quiz(service, quiz_subject.subject_id)

    with pytest.raises(
        RuntimeError,
        match="at least one question",
    ):
        service.publish_quiz(quiz["quiz_id"])


def test_publish_releases_transaction_after_validation_error(
    quiz_db_session,
    quiz_subject,
):
    service = make_service(quiz_db_session)
    quiz = make_draft_quiz(service, quiz_subject.subject_id)
    quiz_db_session.rollback()

    with pytest.raises(RuntimeError, match="at least one question"):
        service.publish_quiz(quiz["quiz_id"])

    assert not quiz_db_session.in_transaction()


def test_publish_requires_two_options_per_question(
    quiz_db_session,
    quiz_subject,
):
    service = make_service(quiz_db_session)
    quiz = make_draft_quiz(service, quiz_subject.subject_id)
    service.add_question(
        quiz_id=quiz["quiz_id"],
        prompt="IAM là gì?",
        options=[{"text": "Only one", "is_correct": True}],
    )

    with pytest.raises(
        RuntimeError,
        match="at least two options",
    ):
        service.publish_quiz(quiz["quiz_id"])


def test_publish_marks_quiz_published(
    quiz_db_session,
    quiz_subject,
    quiz_document,
):
    service = make_service(quiz_db_session)
    quiz = make_draft_quiz(service, quiz_subject.subject_id)
    add_valid_question(
        service,
        quiz["quiz_id"],
        source_document_id=quiz_document.document_id,
    )

    result = service.publish_quiz(quiz["quiz_id"])

    assert result["status"] == "PUBLISHED"
    assert result["question_count"] == 1


def test_publish_is_idempotent(
    quiz_db_session,
    quiz_subject,
    quiz_document,
):
    service = make_service(quiz_db_session)
    quiz = make_draft_quiz(service, quiz_subject.subject_id)
    add_valid_question(
        service,
        quiz["quiz_id"],
        source_document_id=quiz_document.document_id,
    )
    service.publish_quiz(quiz["quiz_id"])

    second = service.publish_quiz(quiz["quiz_id"])

    assert second["status"] == "PUBLISHED"
    assert second["question_count"] == 1


def test_get_published_quiz_hides_answer_key(
    quiz_db_session,
    quiz_subject,
    quiz_document,
):
    service = make_service(quiz_db_session)
    quiz = make_draft_quiz(service, quiz_subject.subject_id)
    add_valid_question(
        service,
        quiz["quiz_id"],
        source_document_id=quiz_document.document_id,
    )
    service.publish_quiz(quiz["quiz_id"])

    result = service.get_published_quiz(quiz["quiz_id"])

    assert result["status"] == "PUBLISHED"
    assert result["question_count"] == 1
    assert result["questions"][0]["prompt"] == "IAM là gì?"
    assert all(
        "is_correct" not in option
        for option in result["questions"][0]["options"]
    )


def test_get_published_quiz_rejects_draft(
    quiz_db_session,
    quiz_subject,
):
    service = make_service(quiz_db_session)
    quiz = make_draft_quiz(service, quiz_subject.subject_id)

    with pytest.raises(
        RuntimeError,
        match="Quiz is not published",
    ):
        service.get_published_quiz(quiz["quiz_id"])


def test_list_published_quizzes_excludes_drafts(
    quiz_db_session,
    quiz_subject,
    quiz_document,
):
    service = make_service(quiz_db_session)
    published = make_draft_quiz(
        service,
        quiz_subject.subject_id,
    )
    add_valid_question(
        service,
        published["quiz_id"],
        source_document_id=quiz_document.document_id,
    )
    service.publish_quiz(published["quiz_id"])
    make_draft_quiz(service, quiz_subject.subject_id)

    results = service.list_published_quizzes(
        subject_id=quiz_subject.subject_id
    )

    assert [quiz["quiz_id"] for quiz in results] == [
        published["quiz_id"]
    ]


def test_publish_quiz_rejects_question_without_source_document(
    quiz_db_session,
    quiz_subject,
):
    service = make_service(quiz_db_session)
    quiz = make_draft_quiz(service, quiz_subject.subject_id)
    service.add_question(
        quiz_id=quiz["quiz_id"],
        prompt="Câu hỏi chưa gắn nguồn?",
        options=[
            {"text": "Đúng", "is_correct": True},
            {"text": "Sai", "is_correct": False},
        ],
        source_document_id=None,
        source_document_version=None,
    )

    with pytest.raises(
        RuntimeError,
        match="source policy document",
    ):
        service.publish_quiz(quiz["quiz_id"])


def test_add_question_rejects_missing_source_document(
    quiz_db_session,
    quiz_subject,
):
    service = make_service(quiz_db_session)
    quiz = make_draft_quiz(service, quiz_subject.subject_id)

    with pytest.raises(
        RuntimeError,
        match="Source policy document not found",
    ):
        add_valid_question(
            service,
            quiz["quiz_id"],
            source_document_id=str(uuid4()),
        )


def test_add_question_rejects_unindexed_source_document(
    quiz_db_session,
    quiz_subject,
):
    unindexed = Document(
        document_id=str(uuid4()),
        subject_id=quiz_subject.subject_id,
        filename="draft.pdf",
        file_type="pdf",
        status="UPLOADED",
    )
    quiz_db_session.add(unindexed)
    quiz_db_session.commit()

    service = make_service(quiz_db_session)
    quiz = make_draft_quiz(service, quiz_subject.subject_id)

    with pytest.raises(
        RuntimeError,
        match="Source policy document must be indexed",
    ):
        add_valid_question(
            service,
            quiz["quiz_id"],
            source_document_id=unindexed.document_id,
        )


def test_add_question_rejects_source_document_from_different_subject(
    quiz_db_session,
    quiz_subject,
):
    other_subject = Subject(
        subject_id=str(uuid4()),
        name="Security",
    )
    quiz_db_session.add(other_subject)
    quiz_db_session.flush()
    foreign_doc = Document(
        document_id=str(uuid4()),
        subject_id=other_subject.subject_id,
        filename="sec.pdf",
        file_type="pdf",
        status="INDEXED",
    )
    quiz_db_session.add(foreign_doc)
    quiz_db_session.commit()

    service = make_service(quiz_db_session)
    quiz = make_draft_quiz(service, quiz_subject.subject_id)

    with pytest.raises(
        RuntimeError,
        match="belong to the quiz category",
    ):
        add_valid_question(
            service,
            quiz["quiz_id"],
            source_document_id=foreign_doc.document_id,
        )
