"""add foreign key from quiz_questions.source_document_id to documents

Revision ID: a1b2c3d4e5f6
Revises: f3b7c9d1e2a4
Create Date: 2026-12-21

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = "a1b2c3d4e5f6"
down_revision: Union[str, Sequence[str], None] = "f3b7c9d1e2a4"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        invalid_count = bind.execute(
            sa.text(
                """
                SELECT count(*)
                FROM quiz_questions q
                WHERE q.source_document_id IS NOT NULL
              AND (
                q.source_document_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
                OR NOT EXISTS (
                    SELECT 1 FROM documents d
                    WHERE d.document_id::text = lower(q.source_document_id)
                )
              )
                """
            )
        ).scalar_one()
        if invalid_count:
            raise RuntimeError(
                f"{invalid_count} quiz source references need repair "
                "before adding the document foreign key"
            )
        missing_published_count = bind.execute(
            sa.text(
                """
                SELECT count(*)
                FROM quiz_questions q
                JOIN quizzes quiz ON quiz.quiz_id = q.quiz_id
                WHERE quiz.status = 'PUBLISHED'
                  AND q.source_document_id IS NULL
                """
            )
        ).scalar_one()
        if missing_published_count:
            raise RuntimeError(
                f"{missing_published_count} published quiz questions "
                "have no source document"
            )
        op.add_column(
            "quiz_questions",
            sa.Column(
                "source_document_label_legacy",
                sa.String(length=100),
                nullable=True,
            ),
        )
        op.execute(
            "UPDATE quiz_questions "
            "SET source_document_label_legacy = source_document_version "
            "WHERE source_document_version IS NOT NULL"
        )
        op.alter_column(
            "quiz_questions",
            "source_document_id",
            existing_type=sa.String(length=100),
            type_=sa.UUID(as_uuid=False),
            postgresql_using="source_document_id::uuid",
            existing_nullable=True,
        )
        op.execute(
            "UPDATE quiz_questions "
            "SET source_document_version = source_document_id::text"
        )

    op.create_index(
        "ix_quiz_questions_source_document_id",
        "quiz_questions",
        ["source_document_id"],
        unique=False,
    )
    op.create_foreign_key(
        "fk_quiz_questions_source_document_id",
        "quiz_questions",
        "documents",
        ["source_document_id"],
        ["document_id"],
        ondelete="RESTRICT",
    )


def downgrade() -> None:
    op.drop_constraint(
        "fk_quiz_questions_source_document_id",
        "quiz_questions",
        type_="foreignkey",
    )
    op.drop_index(
        "ix_quiz_questions_source_document_id",
        table_name="quiz_questions",
    )
    bind = op.get_bind()
    if bind.dialect.name == "postgresql":
        op.execute(
            "UPDATE quiz_questions "
            "SET source_document_version = source_document_label_legacy "
            "WHERE source_document_label_legacy IS NOT NULL"
        )
        op.drop_column(
            "quiz_questions", "source_document_label_legacy"
        )
        op.alter_column(
            "quiz_questions",
            "source_document_id",
            existing_type=sa.UUID(as_uuid=False),
            type_=sa.String(length=100),
            postgresql_using="source_document_id::text",
            existing_nullable=True,
        )
