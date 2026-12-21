from typing import Any

from app.repos.quiz_repository import QuizRepository


class QuizAuthoringService:
    """
    Quản lý việc soạn và xuất bản quiz.

    Chỉ quiz ở trạng thái PUBLISHED mới được trả về cho nhân viên.
    Đáp án đúng (answer key) chỉ lưu ở server và không nằm trong read model.
    """

    def __init__(self, quiz_repo: QuizRepository):
        self.quiz_repo = quiz_repo

    def create_quiz(
        self,
        *,
        subject_id: str,
        title: str,
    ) -> dict[str, Any]:
        quiz = self.quiz_repo.create_quiz(
            subject_id=subject_id,
            title=title,
        )

        return self._serialize_summary(
            quiz,
            question_count=0,
        )

    def add_question(
        self,
        *,
        quiz_id: str,
        prompt: str,
        options: list[dict[str, Any]],
        source_document_id: str | None = None,
        source_document_version: str | None = None,
    ) -> dict[str, Any]:
        quiz = self.quiz_repo.get_quiz(quiz_id)

        if quiz is None:
            raise RuntimeError("Quiz not found")

        if quiz.status != "DRAFT":
            raise RuntimeError(
                "Only draft quizzes can be edited"
            )

        correct_count = sum(
            1 for option in options if option.get("is_correct")
        )
        if correct_count != 1:
            raise RuntimeError(
                "A question must have exactly one correct option"
            )

        normalized_source_doc_id = (
            source_document_id.strip()
            if isinstance(source_document_id, str)
            else None
        ) or None
        canonical_source_version = None
        if normalized_source_doc_id is not None:
            document = self.quiz_repo.get_document(
                normalized_source_doc_id
            )
            self._validate_source_document(
                document=document,
                subject_id=quiz.subject_id,
            )
            canonical_source_version = self._source_version(document)
        if (
            source_document_version is not None
            and source_document_version != canonical_source_version
        ):
            raise RuntimeError("Source version does not match the document")

        question, created_options = self.quiz_repo.add_question_with_options(
            quiz_id=quiz_id,
            prompt=prompt,
            source_document_id=normalized_source_doc_id,
            source_document_version=canonical_source_version,
            options=options,
        )

        return {
            "question_id": question.question_id,
            "prompt": question.prompt,
            "position": question.position,
            "source_document_id": (
                question.source_document_id
            ),
            "source_document_version": (
                question.source_document_version
            ),
            "options": [
                {
                    "option_id": option.option_id,
                    "text": option.text,
                    "position": option.position,
                }
                for option in created_options
            ],
        }

    def publish_quiz(self, quiz_id: str) -> dict[str, Any]:
        with self.quiz_repo.locked_quiz(quiz_id) as quiz:
            return self._publish_locked_quiz(quiz_id, quiz)

    def _publish_locked_quiz(
        self, quiz_id: str, quiz: Any
    ) -> dict[str, Any]:

        if quiz is None:
            raise RuntimeError("Quiz not found")

        if quiz.status == "PUBLISHED":
            return {
                "quiz_id": quiz.quiz_id,
                "status": "PUBLISHED",
                "question_count": (
                    self.quiz_repo.count_questions(quiz_id)
                ),
            }

        if quiz.status != "DRAFT":
            raise RuntimeError(
                "Only draft quizzes can be published"
            )

        questions = self.quiz_repo.get_questions(quiz_id)

        if not questions:
            raise RuntimeError(
                "Quiz must have at least one question"
            )

        question_ids = [
            question.question_id for question in questions
        ]
        correct_options = self.quiz_repo.get_correct_options(
            question_ids
        )
        options_by_question = (
            self.quiz_repo.get_options_for_questions(
                question_ids
            )
        )

        source_doc_ids = sorted(
            {
                question.source_document_id.strip()
                for question in questions
                if question.source_document_id
                and question.source_document_id.strip()
            }
        )
        documents_by_id = self.quiz_repo.get_documents_by_ids(
            source_doc_ids
        )

        for question in questions:
            if len(options_by_question.get(
                question.question_id,
                [],
            )) < 2:
                raise RuntimeError(
                    "Every question must have at least two options"
                )

            if question.question_id not in correct_options:
                raise RuntimeError(
                    "Every question must have an approved answer key"
                )

            if not (
                question.source_document_id
                and question.source_document_id.strip()
            ):
                raise RuntimeError(
                    "Every question must reference a source policy document"
                )

            document = documents_by_id.get(
                question.source_document_id.strip()
            )
            self._validate_source_document(
                document=document,
                subject_id=quiz.subject_id,
            )
            if question.source_document_version != self._source_version(
                document
            ):
                raise RuntimeError(
                    "Source version does not match the document"
                )

        published_quiz = self.quiz_repo.publish_quiz(quiz_id)

        return {
            "quiz_id": published_quiz.quiz_id,
            "status": "PUBLISHED",
            "question_count": len(questions),
        }

    @staticmethod
    def _source_version(document: Any) -> str | None:
        return document.document_id if document is not None else None

    @staticmethod
    def _validate_source_document(
        *,
        document: Any,
        subject_id: str,
    ) -> None:
        if document is None:
            raise RuntimeError(
                "Source policy document not found"
            )
        if document.status != "INDEXED":
            raise RuntimeError(
                "Source policy document must be indexed"
            )
        if document.subject_id != subject_id:
            raise RuntimeError(
                "Source policy document must belong to the quiz category"
            )

    def list_published_quizzes(
        self,
        *,
        subject_id: str,
    ) -> list[dict[str, Any]]:
        quizzes = self.quiz_repo.list_published_by_subject(
            subject_id
        )

        return [
            self._serialize_summary(
                quiz,
                question_count=(
                    self.quiz_repo.count_questions(
                        quiz.quiz_id
                    )
                ),
            )
            for quiz in quizzes
        ]

    def get_published_quiz(
        self,
        quiz_id: str,
    ) -> dict[str, Any]:
        quiz = self.quiz_repo.get_quiz(quiz_id)

        if quiz is None:
            raise RuntimeError("Quiz not found")

        if quiz.status != "PUBLISHED":
            raise RuntimeError("Quiz is not published")

        questions = self.quiz_repo.get_questions(quiz_id)
        question_ids = [
            question.question_id for question in questions
        ]
        options_by_question = (
            self.quiz_repo.get_options_for_questions(
                question_ids
            )
        )

        return {
            "quiz_id": quiz.quiz_id,
            "subject_id": quiz.subject_id,
            "title": quiz.title,
            "status": "PUBLISHED",
            "question_count": len(questions),
            "questions": [
                {
                    "question_id": question.question_id,
                    "prompt": question.prompt,
                    "position": question.position,
                    "source_document_id": (
                        question.source_document_id
                    ),
                    "source_document_version": (
                        question.source_document_version
                    ),
                    "options": [
                        {
                            "option_id": option.option_id,
                            "text": option.text,
                            "position": option.position,
                        }
                        for option in options_by_question.get(
                            question.question_id,
                            [],
                        )
                    ],
                }
                for question in questions
            ],
        }

    @staticmethod
    def _serialize_summary(
        quiz: Any,
        *,
        question_count: int,
    ) -> dict[str, Any]:
        return {
            "quiz_id": quiz.quiz_id,
            "subject_id": quiz.subject_id,
            "title": quiz.title,
            "status": quiz.status,
            "question_count": question_count,
        }
