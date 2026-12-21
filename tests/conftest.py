import os
from uuid import uuid4


os.environ["DATABASE_URL"] = "sqlite:///./cloudmentor-test.db"
os.environ.setdefault("GEMINI_API_KEY", "test-key")
os.environ.setdefault("JWT_SECRET", "test-only-jwt-secret-at-least-32-bytes")
os.environ.setdefault("LOG_FORMAT", "json")

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import app.db_models  # noqa: E402,F401 - register tables on Base.metadata
from app.core.database import Base
from app.db_models.document import Document
from app.db_models.subject import Subject


@pytest.fixture
def quiz_db_session():
    engine = create_engine(
        "sqlite+pysqlite:///:memory:",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )

    Base.metadata.create_all(bind=engine)

    TestingSession = sessionmaker(
        autocommit=False,
        autoflush=False,
        bind=engine,
    )

    db = TestingSession()

    try:
        yield db
    finally:
        db.close()
        Base.metadata.drop_all(bind=engine)
        engine.dispose()


@pytest.fixture
def quiz_subject(quiz_db_session):
    subject = Subject(
        subject_id=str(uuid4()),
        name="Cloud Computing",
    )
    quiz_db_session.add(subject)
    quiz_db_session.commit()
    quiz_db_session.refresh(subject)
    return subject


@pytest.fixture
def quiz_document(quiz_db_session, quiz_subject):
    document = Document(
        document_id=str(uuid4()),
        subject_id=quiz_subject.subject_id,
        filename="policy.pdf",
        file_type="pdf",
        status="INDEXED",
    )
    quiz_db_session.add(document)
    quiz_db_session.commit()
    quiz_db_session.refresh(document)
    return document
