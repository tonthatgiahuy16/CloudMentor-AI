# Render Public Demo Runbook

This runbook describes the constrained single-company demo configuration in `render.yaml`. It is not a production-readiness claim: while JWT authentication and `admin`/`employee` role checks are implemented for the single-company demo, the application still lacks multi-tenant isolation, automated independent backups, a multi-instance rate-limit store, and external monitoring and alerting.

## Current demo content boundary

The [seed service](../app/services/demo_seed_service.py) now activates indexed documents using the date in the [manifest](../demo-sources/manifest.json). Repeating the seed activates matching indexed documents left without a date by earlier runs. Confirm `applicable_count` before sharing a deployment.

The seed service loads only filenames listed in `demo-sources/manifest.json`. The current manifest lists four Data Engineering documents. `demo-sources/sample_onboarding_policy_2026.txt` is present in the repository but is **not currently listed in that manifest**, so the existing Render seed operation will not load it. To publish an onboarding demo, first update and review the seed manifest and verify the policy's effective date/version activation workflow; then redeploy and seed. Do not describe the onboarding policy as available in a deployed demo until that run is verified.

The onboarding API is under `/quizzes/`: training owners create and publish reviewed quizzes; employees list published quizzes, start attempts, submit answers, and review results. Relevant routes include `POST /quizzes/`, `POST /quizzes/{quiz_id}/questions`, `POST /quizzes/{quiz_id}/publish`, `GET /quizzes/?subject_id=...`, `POST /quizzes/{quiz_id}/attempts`, and `POST /quizzes/attempts/{attempt_id}/submit`. **These quiz mutation routes are also blocked while `DEMO_MODE=true`**, and the seed service currently seeds documents only, not quiz definitions. Therefore the current Render blueprint cannot demonstrate interactive quiz authoring or attempts. That requires a reviewed pre-seeded quiz/read-only attempt design or a deliberately scoped demo-mode change before deployment. Because `GET /subjects/` and `POST /chat/` require a session cookie or bearer token, a public demo deployment must provision a sample `employee` account (e.g., via `scripts.create_user`) and set `JWT_SECRET`. Avoid real employee identities or confidential company policies.

## Staging checks before public access

Uvicorn alone handles forwarded addresses and schemes. Replace the old
`TRUST_PROXY_HEADERS` flag with `FORWARDED_ALLOW_IPS` in the API process
environment. Use a comma-separated list of verified proxy addresses for the
direct peer and intermediary proxies. Never use `*` or assume a fixed hop count.
Confirm the trusted addresses with the operator. For initial diagnostics use
loopback only, compare the peer and forwarded chain privately with masked
addresses, then apply the verified list and restart. Do not retain raw headers.
Check that the resolved scheme is HTTPS and that two distinct public IPs
resolve separately. In an isolated test window, the eleventh login from A
within 60 seconds should return 429 while B can still log in. Login and token
requests share a counter. Chat uses a separate counter. Each process has
its own counters, so use one worker and one instance for this demo.

Use a real browser on the deployed frontend. Verify the preflight allows
the exact origin, credentials and `X-Requested-With`. Check that login sets
an HttpOnly, Secure, SameSite=None cookie, then reload and confirm
`GET /auth/me` succeeds. Check a protected request after expiry returns
401 and opens the login screen. Log in again, log out and confirm
`/auth/me` returns 401. Repeat with third-party cookies blocked. If the
browser refuses the cookie, use HTTPS frontend and API hosts under the
same registrable domain and retest.

## Provisioning

1. Push the reviewed files to the Git repository, then create a Render Blueprint from `render.yaml`.
2. During Blueprint creation, set `GEMINI_API_KEY` only in Render's secret field. Do not put it in Git, the frontend, or a browser environment variable.
3. After Render assigns URLs, configure both values and redeploy in this order:
   - API `CORS_ALLOWED_ORIGINS`: the exact static-site origin, for example `https://cloudmentor-demo-web.onrender.com`.
   - Static site `VITE_API_URL`: the complete API origin, for example `https://cloudmentor-demo-api.onrender.com`.

   `VITE_*` values are compiled into the static bundle, so changing the API URL requires a frontend rebuild. Do not use a Render private-network host for this value because browsers cannot reach it.
4. Confirm the web service has one instance, one disk mounted at `/data`, and `DEMO_MODE=true`. The blueprint sets `/data/sources` as canonical local source storage and `/data/chroma` as the derived index.

## Seed before sharing

The bundled `demo-sources/` files listed in `demo-sources/manifest.json` are the only files accepted by the internal seed route. Set `DEMO_SEED_TOKEN` as a Render secret, call `POST /internal/demo-seed` with that value in `X-Demo-Seed-Token`, then remove the secret and redeploy after a successful seed. The route accepts no upload or source path from a caller. Keep `DEMO_MODE=true`; public mutation routes remain blocked even if a caller bypasses the frontend. Seeding does not create a quiz. Quiz authoring and attempt submission are consequently unavailable in this Render configuration until the demo design is extended as described above.

## Release checks

1. Confirm `GET /healthz` returns `200` and `GET /readyz` returns `200`.
2. Sign in as the sample employee. Use the returned seed subject ID in `GET /chat/scope?subject_id=<subject_id>`. If `applicable_count` is zero, stop the release. Repeating the seed skips active duplicates. Prepare reviewed policy versions in a controlled environment before public access and keep the public API in demo mode. Once eligible documents exist, ask a question and inspect its citations. The full document list requires an admin.
3. Check that `GET /auth/me` returns `401` without a session and that employees receive `403` for `GET /documents/`. With valid credentials and the required browser headers, confirm demo mode blocks subject creation, uploads and quiz mutations. Verify authoring and submission locally with demo mode off.
4. Send more than `CHAT_RATE_LIMIT_PER_MINUTE` chat requests from one IP and confirm the next response is `429`.
5. Verify browser CORS permits only the configured static-site origin.

## Operating boundaries

- PostgreSQL is the system of record. Chroma under `/data/chroma` is derived and can be rebuilt from retained source files and PostgreSQL metadata.
- Render's persistent disk survives restarts and redeploys only under `/data`. It is attached to one runtime instance, is unavailable to pre-deploy commands, and does not replace an independent backup.
- The in-memory rate limiter is per API instance. The blueprint intentionally pins the service at one instance because the persistent disk also requires a single attached instance.
- While JWT authentication and `admin`/`employee` role checks are implemented for the single-company demo, tenant isolation, production key/secret rotation, and employee-data retention rules are still required before real organizational use.
- Test restore/rebuild and an independent PostgreSQL plus `/data` backup procedure before describing this deployment as anything beyond a demo.
