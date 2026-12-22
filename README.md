# CloudMentor AI

[![Tests](https://github.com/tonthatgiahuy16/CloudMentor-AI/actions/workflows/tests.yml/badge.svg)](https://github.com/tonthatgiahuy16/CloudMentor-AI/actions/workflows/tests.yml)

CloudMentor AI helps employees look up policies in Vietnamese and complete onboarding quizzes. Training admins manage effective dates, publish reviewed questions and inspect completion and scores. The project uses sample data for one company.

**The data engineering problem** is keeping answers traceable when a policy changes. PostgreSQL decides which document versions apply. Chroma searches only the eligible IDs, and citations point back to the retained source.

**What I built:** document ingestion and version lifecycle in PostgreSQL; source-linked retrieval through a rebuildable Chroma index; and admin/employee workspaces for quizzes, server-side grading and training results.

[Watch the lookup demo](#demo) · [Run locally](#run-locally) · [Check the pipeline](#verify-the-workflow) · [Test evidence](docs/PROJECT_STATUS.md) · [Frontend guide](frontend/README.md)

## Demo

### [▶ Watch the full demo · 45 seconds](https://github.com/tonthatgiahuy16/CloudMentor-AI/releases/download/portfolio-demo-2026-12/cloudmentor-demo.mp4)

![CloudMentor AI policy lookup showing a Vietnamese answer beside source citation metadata](docs/assets/cloudmentor-lookup.gif)

*Policy lookup (Vietnamese UI with English captions): the answer appears beside its source's effective date, line range and `document_id`.*

## How data moves

```mermaid
flowchart LR
    UI["React + TypeScript"] --> API["FastAPI"]
    API --> PG[("PostgreSQL<br/>users, policies, quizzes, events")]
    API --> Source["Original files<br/>local or MinIO"]
    Source --> Ingest["Extract, clean, chunk<br/>and embed with BGE-M3"]
    Ingest --> Index[("Chroma<br/>cosine index")]
    PG -->|eligible IDs| Search["Subject and date filter"]
    API -->|question| Search
    Search -->|filtered search| Index
    Index -->|matching chunks and metadata| Context["Answer context"]
    Context --> Gemini["Gemini"]
    Gemini -->|generated answer| API
    Context -->|source citations| API
    API -->|answer and citations| UI
```

When a policy version is replaced, PostgreSQL closes the old version's effective window and selects only applicable document IDs for retrieval. Chroma searches within those IDs, so remaining vectors from the old version are not eligible for the answer context.

| Stage | Contract | Implementation |
| --- | --- | --- |
| Ingest | Reserve a document ID, reject active duplicates by subject and SHA-256, and retain the original with its URI and byte count. | [Storage selection](app/storage/source_storage_factory.py) · [Document registry](app/repos/document_repository.py) |
| Extract | Preserve PDF pages, UTF-8 TXT line ranges and DOCX paragraph ranges. DOCX includes body tables and anchored text boxes. PDF supports ruled tables and local Vietnamese/English OCR. | [Lifecycle tests](tests/test_document_lifecycle_e2e.py) · [PDF tests](tests/test_pdf_extraction.py) |
| Retrieve | Require an active subject and indexed versions with `effective_from <= date` and no end date or `date < effective_until`. The UI uses the business date. The API also accepts `as_of` on `POST /chat/`. | [Eligibility query](app/repos/document_repository.py) · [Chat service](app/services/chat_service.py) |
| Assess | PostgreSQL stores quizzes, answers and attempts. The server grades submissions on a 0–1 scale. The UI compares the raw score with 0.8 before formatting. | [Grading](app/services/quiz_grading_service.py) · [Score display](frontend/src/services/score.ts) |
| Recover | Use retained originals and metadata to rebuild the derived index. A collection with an incompatible distance metric requires an explicit rebuild. | [Rebuild procedure](docs/AUTH_OBSERVABILITY_OPERATIONS.md) · [Drift policy](docs/RECONCILIATION_REPORT_ONLY_DRIFT_POLICY.md) |

If no eligible evidence is found, the API returns a no-evidence answer with no sources. Retained originals support rebuilding Chroma, but PostgreSQL and Chroma do not share a transaction; [reconciliation procedures](docs/RECONCILIATION_REPORT_ONLY_DRIFT_POLICY.md) help detect drift. Reprocess previously indexed documents to pick up newly supported content. OCR and borderless tables can lose cell relationships, so review extracted evidence before relying on it.

## Screenshots

These local captures show the **Precision Monochrome** interface with `DEMO_MODE=false` using the sample policy `sample_onboarding_policy_2026.txt` (`effective_from: 2026-11-09`). The authoring capture predates removal of the bulk sample-import buttons. The [hosted Render configuration](docs/RENDER_PUBLIC_DEMO.md) blocks quiz authoring and attempts.

<details>
<summary><b>View admin and employee workflows</b></summary>

| Admin policy and authoring | Employee quiz / Admin reporting |
| :--- | :--- |
| **Policy Library**<br>![Admin Policy Library](docs/assets/admin-01-policy-inventory.png)<br>*Track active versions, chapters, and effective dates.* | **Taking an Onboarding Quiz**<br>![Employee Taking Quiz](docs/assets/employee-02-take-quiz.png)<br>*Complete server-graded quizzes linked to source `document_id`.* |
| **Quiz Authoring & Quality Gate**<br>![Admin Quiz Authoring](docs/assets/admin-02-quiz-authoring.png)<br>*Unlinked draft questions warn inline and disable publish.* | **Training Overview**<br>![Admin Training Overview](docs/assets/admin-03-training-overview.png)<br>*Report tables precede charts with explicit small-sample caveats.* |

</details>

## Run locally

Use **Python 3.11**, **Node.js 24** with npm, and **Docker Compose** for the bundled PostgreSQL and MinIO services. Run the PowerShell commands from the repository root. An existing PostgreSQL service and local file storage also work without Docker.

### 1. Configure the API

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

Edit the private `.env` using [the template](.env.example). Keep secrets out of Git and the frontend.

- Set `DATABASE_URL` for the intended PostgreSQL database using the `postgresql+psycopg` driver. With Compose, match `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` and the published port. Changing these variables does not reset an existing database role.
- Set a long random `JWT_SECRET` and supply `GEMINI_API_KEY` for answer generation. Check that the template's `MODEL_NAME` is available to your Gemini account and set it to an available model if needed. The first embedding run may download `BAAI/bge-m3`. Use sample documents and questions because answer generation sends context to Gemini.
- Keep `DEMO_MODE=false` for local authoring. Use `localhost` consistently for both services. The default allowed frontend origin is `http://localhost:5173`.
- For Compose, configure the MinIO credentials in the template too. The API stores originals locally unless you select `CLOUDMENTOR_SOURCE_STORAGE=minio`.

### 2. Prepare the database and accounts

Skip the Compose commands if you use an existing PostgreSQL server with local source storage. If port 5432 is occupied, use that server or set a free `POSTGRES_PORT` and update `DATABASE_URL` accordingly.

```powershell
docker compose up -d
docker compose ps -a
```

Wait for PostgreSQL to become healthy. For MinIO, check that `minio-init` exits successfully. Confirm the target database before applying migrations.

```powershell
py -3.11 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
npm.cmd ci --prefix scripts/pdf-ocr --ignore-scripts
python -m alembic upgrade head
python -m scripts.create_user --employee-id admin --role admin
python -m scripts.create_user --employee-id employee --role employee
```

The [account command](scripts/create_user.py) prompts twice with hidden input. Reusing an employee ID updates the application password and role. It does not reset a PostgreSQL password. The OCR worker runs on the API host even when the frontend is hosted separately.

### 3. Start both services

In the activated terminal, run the API.

```powershell
python -m uvicorn app.main:app --reload
```

In a second terminal at the repository root, check the API and start the frontend.

```powershell
Invoke-RestMethod http://localhost:8000/healthz
Invoke-RestMethod http://localhost:8000/readyz
npm.cmd ci --prefix frontend
npm.cmd run dev --prefix frontend -- --strictPort
```

Open [the workspace](http://localhost:5173) or [the API reference](http://localhost:8000/docs). [Health checks](app/api/health.py) return `ok` for liveness and `ready` after checking PostgreSQL and Chroma. Readiness does not exercise Gemini or OCR.

## Verify the workflow

1. As `admin`, create a subject, upload the [sample policy](demo-sources/sample_onboarding_policy_2026.txt) and activate it for the current date. Verify the effective date in the library. Upload and activation are separate requests, so the upload message alone cannot confirm applicability.
2. Create a draft quiz. For each question, write it or fill the form from a sample, verify the wording and answer against the policy, select the source document, then add it to the draft. Publish after every question has a source. Older drafts containing unlinked bulk-imported questions cannot be published through this UI; start a new draft for those questions.
3. As `employee`, select the subject, check the document counts, ask a question and inspect the source location and effective date. Submit the quiz, reload the workspace and reopen **Kết quả bài làm của tôi** to check persisted history.
4. As `admin`, open **Tổng quan đào tạo** to compare graded attempts and pass rates. The subject selector scopes the report. Text search narrows the detail table only.

The browser uses an HttpOnly cookie from `POST /auth/login`. It restores identity with `GET /auth/me` and returns to login on a protected 401 for that session. API clients can still use `POST /auth/token` for a bearer token. See [access rules and request tracing](docs/AUTH_OBSERVABILITY_OPERATIONS.md) for CSRF headers, roles and pipeline metrics.

## Tests and evidence

With the virtual environment active and both npm installations complete, run the following from the repository root.

```powershell
python -m pip install -r requirements-test.txt
python -m pytest -q
npm.cmd run lint --prefix frontend
npm.cmd test --prefix frontend
npm.cmd run build --prefix frontend
```

Local check on 2026-12-22 (uncommitted working tree based on `571191f`): backend `534 passed, 5 skipped, 2 warnings`; frontend `21 passed`, lint and build passed. The skipped backend cases require opt-in MinIO or PostgreSQL integration services; frontend tests use jsdom and simulated HTTP responses. See the [dated test record](docs/PROJECT_STATUS.md#local-verification-2026-12-22) for the commands and scope.

The [test workflow](.github/workflows/tests.yml) separates backend, frontend, MinIO recovery and PostgreSQL concurrency checks. The [dated results](docs/PROJECT_STATUS.md) record earlier checks on the revisions named there. CI and real-browser behavior for this working tree have not been verified.

## Scope and operations

This single-company demo uses process-local login and chat limits. Tenant isolation, independent backup and restore drills, external alerting and broader human evaluation of answers remain open.

**Render demo configuration (deployment not verified).** The seed service activates indexed files listed in the manifest using their manifest dates. The current manifest does not include the onboarding policy, and `DEMO_MODE=true` blocks quiz authoring and attempts. Check policy eligibility, proxy trust and cookies with the [release checklist](docs/RENDER_PUBLIC_DEMO.md#release-checks) before sharing a deployment.

- [Project goals](docs/PROJECT_GOALS.md) and [target architecture](docs/TARGET_ARCHITECTURE.md) describe the intended scope.
- [Project status](docs/PROJECT_STATUS.md) records implementation evidence and known limitations.
- [Operations](docs/AUTH_OBSERVABILITY_OPERATIONS.md) covers request IDs, pipeline metrics, retrieval calibration and index rebuilds.
- [Render runbook](docs/RENDER_PUBLIC_DEMO.md) describes the restricted demo.

---

**Ton That Gia Huy** · Data Engineering and Backend candidate
[GitHub](https://github.com/tonthatgiahuy16) · [LinkedIn](https://www.linkedin.com/in/ton-that-gia-huy)
