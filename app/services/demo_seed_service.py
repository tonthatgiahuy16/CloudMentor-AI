import json
from datetime import date
from hashlib import sha256
from pathlib import Path
from uuid import uuid4


class DemoSeedService:
    def __init__(self, *, subject_repo, pdf_service, policy_version_service, seed_dir: Path):
        self.subject_repo = subject_repo
        self.pdf_service = pdf_service
        self.policy_version_service = policy_version_service
        self.seed_dir = seed_dir

    def seed(self) -> dict:
        manifest_path = self.seed_dir / "manifest.json"
        try:
            manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            subject_name = manifest["subject"]
            documents = manifest["documents"]
            effective_from = date.fromisoformat(manifest["effective_from"])
        except (OSError, ValueError, KeyError, TypeError) as exc:
            raise RuntimeError("Demo seed manifest is invalid") from exc

        subject = self.subject_repo.get_by_name(subject_name)
        if subject is None:
            subject = self.subject_repo.create(name=subject_name)

        seeded = 0
        skipped = 0
        for entry in documents:
            filename = entry.get("filename") if isinstance(entry, dict) else None
            chapter = entry.get("chapter") if isinstance(entry, dict) else None
            if not isinstance(filename, str) or Path(filename).name != filename:
                raise RuntimeError("Demo seed manifest contains an invalid filename")
            source_path = self.seed_dir / filename
            data = source_path.read_bytes()
            digest = sha256(data).hexdigest()
            existing = self.pdf_service.find_active_duplicate(
                subject_id=subject.subject_id, content_sha256=digest,
            )
            if existing is not None:
                if existing.effective_from is None:
                    self.policy_version_service.activate(
                        document_id=existing.document_id,
                        effective_from=effective_from,
                    )
                skipped += 1
                continue
            document_id = str(uuid4())
            self.pdf_service.upload(
                source_data=data,
                subject_id=subject.subject_id,
                chapter=chapter,
                document_id=document_id,
                original_filename=filename,
                content_sha256=digest,
                file_size_bytes=len(data),
            )
            self.policy_version_service.activate(
                document_id=document_id,
                effective_from=effective_from,
            )
            seeded += 1
        return {"subject_id": subject.subject_id, "seeded": seeded, "skipped": skipped}
