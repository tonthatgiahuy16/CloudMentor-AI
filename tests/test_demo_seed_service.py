import json
from types import SimpleNamespace

from app.services.demo_seed_service import DemoSeedService


class FakeSubjectRepository:
    def __init__(self):
        self.subject = None

    def get_by_name(self, _name):
        return self.subject

    def create(self, *, name):
        self.subject = SimpleNamespace(subject_id="demo-subject", name=name)
        return self.subject


class FakePDFService:
    def __init__(self):
        self.digests = {}

    def find_active_duplicate(self, *, content_sha256, **_kwargs):
        return self.digests.get(content_sha256)

    def upload(self, *, content_sha256, document_id, **_kwargs):
        document = SimpleNamespace(document_id=document_id, effective_from=None)
        self.digests[content_sha256] = document
        return 1


class FakePolicyVersionService:
    def __init__(self, pdf_service):
        self.pdf_service = pdf_service
        self.calls = []

    def activate(self, *, document_id, effective_from):
        self.calls.append((document_id, effective_from))
        for document in self.pdf_service.digests.values():
            if document.document_id == document_id:
                document.effective_from = effective_from
                return document
        raise AssertionError("Unknown document")


def test_seed_is_idempotent_for_manifest_documents(tmp_path):
    (tmp_path / "lesson.txt").write_text("pipeline data", encoding="utf-8")
    (tmp_path / "manifest.json").write_text(
        json.dumps({
            "subject": "Data Engineering Fundamentals",
            "effective_from": "2026-01-01",
            "documents": [{"filename": "lesson.txt", "chapter": 1}],
        }),
        encoding="utf-8",
    )
    subject_repo = FakeSubjectRepository()
    pdf_service = FakePDFService()
    policy_version_service = FakePolicyVersionService(pdf_service)
    service = DemoSeedService(
        subject_repo=subject_repo,
        pdf_service=pdf_service,
        policy_version_service=policy_version_service,
        seed_dir=tmp_path,
    )

    first = service.seed()
    second = service.seed()

    assert first == {"subject_id": "demo-subject", "seeded": 1, "skipped": 0}
    assert second == {"subject_id": "demo-subject", "seeded": 0, "skipped": 1}
    assert len(policy_version_service.calls) == 1
    assert next(iter(pdf_service.digests.values())).effective_from.isoformat() == "2026-01-01"


def test_seed_activates_previously_indexed_duplicate(tmp_path):
    (tmp_path / "lesson.txt").write_text("pipeline data", encoding="utf-8")
    (tmp_path / "manifest.json").write_text(json.dumps({
        "subject": "Data Engineering Fundamentals",
        "effective_from": "2026-01-01",
        "documents": [{"filename": "lesson.txt", "chapter": 1}],
    }), encoding="utf-8")
    subject_repo = FakeSubjectRepository()
    pdf_service = FakePDFService()
    policy = FakePolicyVersionService(pdf_service)
    service = DemoSeedService(
        subject_repo=subject_repo, pdf_service=pdf_service,
        policy_version_service=policy, seed_dir=tmp_path,
    )
    first = service.seed()
    next(iter(pdf_service.digests.values())).effective_from = None
    second = service.seed()
    assert first["seeded"] == 1
    assert second == {"subject_id": "demo-subject", "seeded": 0, "skipped": 1}
    assert len(policy.calls) == 2
