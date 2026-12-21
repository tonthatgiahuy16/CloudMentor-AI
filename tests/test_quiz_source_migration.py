import runpy
from pathlib import Path
from types import SimpleNamespace

import pytest


MIGRATION = (
    Path(__file__).resolve().parents[1]
    / "alembic/versions/a1b2c3d4e5f6_add_quiz_question_source_document_fk.py"
)


def test_migration_stops_before_changing_invalid_source_references(
    monkeypatch,
):
    namespace = runpy.run_path(str(MIGRATION))
    operations = namespace["op"]
    bind = SimpleNamespace(
        dialect=SimpleNamespace(name="postgresql"),
        execute=lambda statement: SimpleNamespace(scalar_one=lambda: 2),
    )
    monkeypatch.setattr(operations, "get_bind", lambda: bind)
    monkeypatch.setattr(
        operations,
        "execute",
        lambda statement: pytest.fail("migration changed source data"),
    )

    with pytest.raises(RuntimeError, match="2 quiz source references"):
        namespace["upgrade"]()


def test_migration_stops_for_published_questions_without_a_source(
    monkeypatch,
):
    namespace = runpy.run_path(str(MIGRATION))
    operations = namespace["op"]
    counts = iter((0, 1))
    bind = SimpleNamespace(
        dialect=SimpleNamespace(name="postgresql"),
        execute=lambda statement: SimpleNamespace(
            scalar_one=lambda: next(counts)
        ),
    )
    monkeypatch.setattr(operations, "get_bind", lambda: bind)
    monkeypatch.setattr(
        operations,
        "add_column",
        lambda *args, **kwargs: pytest.fail("migration changed schema"),
    )

    with pytest.raises(RuntimeError, match="1 published quiz questions"):
        namespace["upgrade"]()


def test_migration_preserves_legacy_labels_and_restricts_document_delete(
    monkeypatch,
):
    namespace = runpy.run_path(str(MIGRATION))
    operations = namespace["op"]
    events = []
    bind = SimpleNamespace(
        dialect=SimpleNamespace(name="postgresql"),
        execute=lambda statement: SimpleNamespace(scalar_one=lambda: 0),
    )
    monkeypatch.setattr(operations, "get_bind", lambda: bind)
    for name in ("add_column", "alter_column", "create_index"):
        monkeypatch.setattr(
            operations,
            name,
            lambda *args, _name=name, **kwargs: events.append(
                (_name, args, kwargs)
            ),
        )
    monkeypatch.setattr(
        operations,
        "execute",
        lambda statement: events.append(("execute", str(statement), {})),
    )
    monkeypatch.setattr(
        operations,
        "create_foreign_key",
        lambda *args, **kwargs: events.append(
            ("create_foreign_key", args, kwargs)
        ),
    )

    namespace["upgrade"]()

    sql = [event[1] for event in events if event[0] == "execute"]
    assert any(
        "source_document_label_legacy = source_document_version" in query
        for query in sql
    )
    assert any(
        "source_document_version = source_document_id::text" in query
        for query in sql
    )
    assert events[-1][2]["ondelete"] == "RESTRICT"
