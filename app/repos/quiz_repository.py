from contextlib import contextmanager

from sqlalchemy import func
from sqlalchemy.orm import Session

from app.db_models.document import Document
from app.db_models.quiz import (
    Quiz,
    QuizAttempt,
    QuizAttemptAnswer,
    QuizOption,
    QuizQuestion,
)
from app.db_models.subject import Subject


class QuizRepository:
    def __init__(self, db: Session):
        self.db = db

    # ------------------------------------------------------------------
    # Quiz definitions
    # ------------------------------------------------------------------
    def create_quiz(
        self,
        *,
        subject_id: str,
        title: str,
    ) -> Quiz:
        quiz = Quiz(
            subject_id=subject_id,
            title=title,
            status="DRAFT",
        )
        self.db.add(quiz)
        self.db.commit()
        self.db.refresh(quiz)
        return quiz

    def get_quiz(self, quiz_id: str) -> Quiz | None:
        return (
            self.db.query(Quiz)
            .filter(Quiz.quiz_id == quiz_id)
            .first()
        )

    @contextmanager
    def locked_quiz(self, quiz_id: str):
        try:
            quiz = (
                self.db.query(Quiz)
                .filter(Quiz.quiz_id == quiz_id)
                .with_for_update()
                .first()
            )
            yield quiz
        finally:
            self.db.rollback()

    def list_quizzes_by_subject(
        self,
        subject_id: str,
    ) -> list[Quiz]:
        return (
            self.db.query(Quiz)
            .filter(Quiz.subject_id == subject_id)
            .order_by(Quiz.created_at.desc())
            .all()
        )

    def list_published_by_subject(
        self,
        subject_id: str,
    ) -> list[Quiz]:
        return (
            self.db.query(Quiz)
            .filter(
                Quiz.subject_id == subject_id,
                Quiz.status == "PUBLISHED",
            )
            .order_by(Quiz.published_at.desc())
            .all()
        )

    def publish_quiz(self, quiz_id: str) -> Quiz:
        quiz = self.get_quiz(quiz_id)

        if quiz is None:
            raise RuntimeError("Quiz not found")

        if quiz.status == "PUBLISHED":
            return quiz

        quiz.status = "PUBLISHED"
        quiz.published_at = func.now()

        self.db.commit()
        self.db.refresh(quiz)
        return quiz

    # ------------------------------------------------------------------
    # Questions and options
    # ------------------------------------------------------------------
    def add_question_with_options(
        self,
        *,
        quiz_id: str,
        prompt: str,
        source_document_id: str | None,
        source_document_version: str | None,
        options: list[dict],
    ) -> tuple[QuizQuestion, list[QuizOption]]:
        try:
            quiz = (
                self.db.query(Quiz)
                .filter(Quiz.quiz_id == quiz_id)
                .with_for_update()
                .first()
            )
            if quiz is None:
                raise RuntimeError("Quiz not found")
            if quiz.status != "DRAFT":
                raise RuntimeError("Only draft quizzes can be edited")

            question = QuizQuestion(
                quiz_id=quiz_id,
                prompt=prompt,
                position=self.count_questions(quiz_id),
                source_document_id=source_document_id,
                source_document_version=source_document_version,
            )
            self.db.add(question)
            self.db.flush()

            created_options = []
            for position, option in enumerate(options):
                created_option = QuizOption(
                    question_id=question.question_id,
                    text=option["text"],
                    position=position,
                    is_correct=bool(option.get("is_correct")),
                )
                self.db.add(created_option)
                created_options.append(created_option)
            self.db.commit()
            return question, created_options
        except Exception:
            self.db.rollback()
            raise

    def add_question(
        self,
        *,
        quiz_id: str,
        prompt: str,
        position: int,
        source_document_id: str | None = None,
        source_document_version: str | None = None,
    ) -> QuizQuestion:
        question = QuizQuestion(
            quiz_id=quiz_id,
            prompt=prompt,
            position=position,
            source_document_id=source_document_id,
            source_document_version=source_document_version,
        )
        self.db.add(question)
        self.db.commit()
        self.db.refresh(question)
        return question

    def add_option(
        self,
        *,
        question_id: str,
        text: str,
        position: int,
        is_correct: bool,
    ) -> QuizOption:
        option = QuizOption(
            question_id=question_id,
            text=text,
            position=position,
            is_correct=is_correct,
        )
        self.db.add(option)
        self.db.commit()
        self.db.refresh(option)
        return option

    def get_questions(self, quiz_id: str) -> list[QuizQuestion]:
        return (
            self.db.query(QuizQuestion)
            .filter(QuizQuestion.quiz_id == quiz_id)
            .order_by(QuizQuestion.position.asc())
            .all()
        )

    def get_options_for_questions(
        self,
        question_ids: list[str],
    ) -> dict[str, list[QuizOption]]:
        if not question_ids:
            return {}

        options = (
            self.db.query(QuizOption)
            .filter(QuizOption.question_id.in_(question_ids))
            .order_by(
                QuizOption.question_id.asc(),
                QuizOption.position.asc(),
            )
            .all()
        )

        grouped: dict[str, list[QuizOption]] = {
            question_id: [] for question_id in question_ids
        }
        for option in options:
            grouped.setdefault(
                option.question_id,
                [],
            ).append(option)

        return grouped

    def get_correct_options(
        self,
        question_ids: list[str],
    ) -> dict[str, QuizOption]:
        if not question_ids:
            return {}

        correct_options = (
            self.db.query(QuizOption)
            .filter(
                QuizOption.question_id.in_(question_ids),
                QuizOption.is_correct.is_(True),
            )
            .all()
        )

        return {
            option.question_id: option
            for option in correct_options
        }

    def count_questions(self, quiz_id: str) -> int:
        return (
            self.db.query(func.count(QuizQuestion.question_id))
            .filter(QuizQuestion.quiz_id == quiz_id)
            .scalar()
            or 0
        )

    # ------------------------------------------------------------------
    # Attempts
    # ------------------------------------------------------------------
    def create_attempt(
        self,
        *,
        quiz_id: str,
        employee_id: str,
    ) -> QuizAttempt:
        attempt = QuizAttempt(
            quiz_id=quiz_id,
            employee_id=employee_id,
            status="IN_PROGRESS",
        )
        self.db.add(attempt)
        self.db.commit()
        self.db.refresh(attempt)
        return attempt

    def get_questions_by_ids(
        self,
        question_ids: list[str],
    ) -> dict[str, QuizQuestion]:
        if not question_ids:
            return {}

        questions = (
            self.db.query(QuizQuestion)
            .filter(QuizQuestion.question_id.in_(question_ids))
            .all()
        )
        return {
            question.question_id: question
            for question in questions
        }

    def get_options_by_ids(
        self,
        option_ids: list[str],
    ) -> dict[str, QuizOption]:
        if not option_ids:
            return {}

        options = (
            self.db.query(QuizOption)
            .filter(QuizOption.option_id.in_(option_ids))
            .all()
        )
        return {
            option.option_id: option
            for option in options
        }

    def get_document(
        self,
        document_id: str,
    ) -> Document | None:
        return (
            self.db.query(Document)
            .filter(Document.document_id == document_id)
            .first()
        )

    def get_documents_by_ids(
        self,
        document_ids: list[str],
    ) -> dict[str, Document]:
        if not document_ids:
            return {}

        documents = (
            self.db.query(Document)
            .filter(Document.document_id.in_(document_ids))
            .all()
        )
        return {
            document.document_id: document
            for document in documents
        }

    def get_document_filenames(
        self,
        document_ids: list[str],
    ) -> dict[str, str]:
        if not document_ids:
            return {}

        rows = (
            self.db.query(Document.document_id, Document.filename)
            .filter(Document.document_id.in_(document_ids))
            .all()
        )
        return {
            document_id: filename
            for document_id, filename in rows
        }

    def get_attempt(
        self,
        attempt_id: str,
    ) -> QuizAttempt | None:
        return (
            self.db.query(QuizAttempt)
            .filter(QuizAttempt.attempt_id == attempt_id)
            .first()
        )

    def list_attempts(
        self,
        quiz_id: str,
    ) -> list[QuizAttempt]:
        return (
            self.db.query(QuizAttempt)
            .filter(QuizAttempt.quiz_id == quiz_id)
            .order_by(QuizAttempt.started_at.asc())
            .all()
        )

    def list_graded_attempts_for_employee(
        self,
        employee_id: str,
    ) -> list[tuple[QuizAttempt, str, str, str | None]]:
        rows = (
            self.db.query(
                QuizAttempt,
                Quiz.title,
                Quiz.subject_id,
                Subject.name,
            )
            .join(Quiz, Quiz.quiz_id == QuizAttempt.quiz_id)
            .outerjoin(Subject, Subject.subject_id == Quiz.subject_id)
            .filter(
                QuizAttempt.employee_id == employee_id,
                QuizAttempt.status == "GRADED",
            )
            .order_by(
                QuizAttempt.graded_at.desc(),
                QuizAttempt.started_at.desc(),
            )
            .all()
        )
        return [
            (
                attempt,
                quiz_title,
                subject_id,
                subject_name,
            )
            for attempt, quiz_title, subject_id, subject_name in rows
        ]

    def get_attempt_answers(
        self,
        attempt_id: str,
    ) -> list[QuizAttemptAnswer]:
        return (
            self.db.query(QuizAttemptAnswer)
            .filter(
                QuizAttemptAnswer.attempt_id == attempt_id
            )
            .all()
        )

    def get_answers_for_attempts(
        self,
        attempt_ids: list[str],
    ) -> dict[str, list[QuizAttemptAnswer]]:
        if not attempt_ids:
            return {}

        answers = (
            self.db.query(QuizAttemptAnswer)
            .filter(
                QuizAttemptAnswer.attempt_id.in_(attempt_ids)
            )
            .order_by(
                QuizAttemptAnswer.attempt_id.asc(),
                QuizAttemptAnswer.answered_at.asc(),
            )
            .all()
        )

        grouped: dict[str, list[QuizAttemptAnswer]] = {
            attempt_id: [] for attempt_id in attempt_ids
        }
        for answer in answers:
            grouped.setdefault(
                answer.attempt_id,
                [],
            ).append(answer)

        return grouped

    def finalize_attempt(
        self,
        *,
        attempt_id: str,
        correct_count: int,
        total_questions: int,
        score: float,
        answers: list[dict],
    ) -> QuizAttempt:
        try:
            attempt = self.get_attempt(attempt_id)

            if attempt is None:
                raise RuntimeError("Attempt not found")

            for answer in answers:
                self.db.add(
                    QuizAttemptAnswer(
                        attempt_id=attempt_id,
                        question_id=answer["question_id"],
                        selected_option_id=(
                            answer["selected_option_id"]
                        ),
                        is_correct=answer["is_correct"],
                    )
                )

            attempt.status = "GRADED"
            attempt.correct_count = correct_count
            attempt.total_questions = total_questions
            attempt.score = score
            attempt.graded_at = func.now()

            self.db.commit()
        except Exception:
            self.db.rollback()
            raise

        self.db.refresh(attempt)
        return attempt

    def get_questions_by_ids(
        self,
        question_ids: list[str],
    ) -> dict[str, QuizQuestion]:
        if not question_ids:
            return {}

        questions = (
            self.db.query(QuizQuestion)
            .filter(QuizQuestion.question_id.in_(question_ids))
            .all()
        )
        return {
            question.question_id: question
            for question in questions
        }

    def get_options_by_ids(
        self,
        option_ids: list[str],
    ) -> dict[str, QuizOption]:
        if not option_ids:
            return {}

        options = (
            self.db.query(QuizOption)
            .filter(QuizOption.option_id.in_(option_ids))
            .all()
        )
        return {
            option.option_id: option
            for option in options
        }

    def get_document(
        self,
        document_id: str,
    ) -> Document | None:
        return (
            self.db.query(Document)
            .filter(Document.document_id == document_id)
            .first()
        )

    def get_documents_by_ids(
        self,
        document_ids: list[str],
    ) -> dict[str, Document]:
        if not document_ids:
            return {}

        documents = (
            self.db.query(Document)
            .filter(Document.document_id.in_(document_ids))
            .all()
        )
        return {
            document.document_id: document
            for document in documents
        }

    def get_document_filenames(
        self,
        document_ids: list[str],
    ) -> dict[str, str]:
        if not document_ids:
            return {}

        rows = (
            self.db.query(Document.document_id, Document.filename)
            .filter(Document.document_id.in_(document_ids))
            .all()
        )
        return {
            document_id: filename
            for document_id, filename in rows
        }
