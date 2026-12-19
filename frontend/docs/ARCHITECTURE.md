# Career Copilot — Frontend Architecture

## Folder Structure

```
frontend/src/
├── main.tsx                 Entry point: providers, global error handlers, mount
├── App.tsx                  Route table and auth/workspace route guards only
├── app/                     App entry re-export
├── features/<feature>/      Self-contained feature slices
│   ├── <feature>.api.ts     Typed API calls for the feature (no UI)
│   ├── <feature>.types.ts   Shared types for the feature
│   ├── components/          Presentation and interaction only
│   ├── model/               Pure business logic and data transforms
│   ├── hooks/ (use-*.ts)    Feature-only hooks
│   └── __tests__/           Unit tests (*.test.ts)
├── components/ui/           Shared presentational primitives
├── shared/
│   ├── config/              env.ts (only import.meta.env reader), constants.ts, index.ts
│   ├── lib/                 HTTP client, error model, logger, query client/keys, global handlers
│   ├── ui/                  Shared UI building blocks (selects, workbench, router link)
│   ├── router.ts/routes.ts  Routing helpers and route constants
│   ├── theme.tsx, utils.ts  Theme provider and small pure helpers
└── styles / globals.css     Global styling
```

Backend (FastAPI) keeps a feature layout in `backend/app/features/<feature>/` with
routers in `backend/app/api/routers/`.

## Naming Conventions

| Kind | Convention | Example |
|---|---|---|
| Files | kebab-case | `interview-preparation.tsx` |
| Feature API modules | `<feature>.api.ts` | `jobs.api.ts` |
| Feature type modules | `<feature>.types.ts` | `interview.types.ts` |
| Tests | `*.test.ts(x)` | `jobs.types.test.ts` |
| Components / types | PascalCase | `WorkspaceShell`, `CandidateSkill` |
| Functions / variables | camelCase | `fetchSettingsOverview` |
| Constants | UPPER_SNAKE_CASE | `INITIAL_REQUEST_TIMEOUT_MS` |
| Hooks | `use` prefix | `useWorkspaceBootstrap` |
| Booleans | `is/has/should` prefix | `isDemoSession`, `hasActiveResume` |

## State Management

| State type | Tool | Where |
|---|---|---|
| Server state | TanStack Query | `shared/lib/query-client.ts`, `query-keys.ts`; feature API modules |
| Shared workspace session | React Context | `features/workspace/bootstrap-context.tsx` (single provider, no prop drilling) |
| Shared client auth/demo | Auth module + localStorage/cookie | `features/auth/` |
| Local UI state | `useState` | Inside the owning component |

Rules: no server data is duplicated into global stores; context values are
consumed via hooks (`useWorkspaceBootstrap`), never drilled more than two levels.

## Error Handling

- `shared/lib/client.ts` is the single HTTP client: base URL, bearer token,
  timeout, GET retries with backoff, abort support, cold-start callback,
  coalescing of in-flight GETs.
- Errors are normalized to `ApiError` in `shared/lib/errors.ts` with
  `{ status, code, userMessage, requestId, details }`; internals are shown only
  in development builds.
- `components/ui/error-boundary.tsx` wraps the app and the workspace outlet.
- `shared/lib/global-error-handlers.ts` catches uncaught errors and unhandled
  promise rejections.
- `shared/lib/logger.ts` is the only logging utility (structured, scoped,
  environment aware).

## Environment Configuration

- `shared/config/env.ts` is the only module that reads `import.meta.env`.
- Missing required variables fail fast in production builds.
- All network timings, cache settings, storage keys and upload limits live in
  `shared/config/constants.ts`.
- `.env.example` (root) and `frontend/.env.example` document every variable.
