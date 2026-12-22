# CloudMentor AI workspace

The Vietnamese React and TypeScript interface connects to the FastAPI service. Follow the [local setup](../README.md#run-locally) first to prepare the database, accounts and API.

## Development

Run these commands from `frontend/` with Node.js 24.

```powershell
npm.cmd ci
npm.cmd run dev -- --strictPort
```

Open [localhost:5173](http://localhost:5173). The [API client](src/services/apiConfig.ts) defaults to `http://localhost:8000`. Use the same hostname on both sides. If you change the UI origin, update the API's `CORS_ALLOWED_ORIGINS` and restart the API.

For a separate API host, set `VITE_API_URL` to its browser-accessible origin without a trailing slash. Set `VITE_DEMO_MODE=true` for the restricted interface. The server enforces mutation restrictions through `DEMO_MODE`. Restart Vite after changing settings and rebuild deployed assets. Values prefixed with `VITE_` are public.

## Workspace behavior

| Role | Pages | Data boundary |
| --- | --- | --- |
| Admin | Policy library, quiz authoring and training overview | Draft editing uses an account-specific local cache. Publishing and grading use the API. The subject selector filters the report. Search affects only the detail table. |
| Employee | Policy lookup, quizzes and personal results | `GET /chat/scope` returns counts for the active subject. `GET /quizzes/my-attempts` returns the signed-in user's graded attempts. |

[Session handling](src/services/auth.ts) restores the user through `GET /auth/me`. The browser sends the HttpOnly cookie with requests. A 401 before sign-in is expected. A protected 401 for the active session returns the user to login. If login succeeds but the next call returns 401, check cookie acceptance and the exact allowed origin in the [Render runbook](../docs/RENDER_PUBLIC_DEMO.md).

## Checks

```powershell
npm.cmd run lint
npm.cmd test
npm.cmd run build
```

[Workspace tests](tests/workspace.test.tsx) use Vitest, jsdom and simulated HTTP responses. They exercise session expiry, account changes, draft creation, quiz switching, scoring, citations and report filters. Check cookie behavior and responsive layouts separately in a browser.
