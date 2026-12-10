# Testing Strategy & Verified Results

This document describes how to run the automated test suites in **Vistoria Pro**, summarizes the coverage and verified results observed in this demonstration repository, and explains the boundaries of the mocked test environment.

---

## 1. How to Run Tests

All tests run **offline** without requiring live Gemini, DeepSeek, PostgreSQL, or Cloudflare R2 credentials.

### Backend (Django)
```bash
cd backend
# Activate virtual environment (.venv)
python manage.py check
python manage.py makemigrations --check --dry-run
python manage.py test -v 2
```

### Frontend (TypeScript + Vitest + Vite Build)
```bash
cd frontend
npm ci
npm run lint
npm test
npm run build
```

> **Environment Note (Low Virtual Memory on Windows):** `frontend/vite.config.ts` sets `pool: 'threads'` and `maxWorkers: 1` for Vitest to avoid spawning multiple parallel `jsdom` child processes. On constrained Windows hosts, setting `NODE_OPTIONS=--max-old-space-size=384` prevents V8 commit-allocation failures during `npm ci` / `vitest`.

---

## 2. Verified Execution Results

### Backend Full Suite (`python manage.py test -v 2`)
- **Total executed:** `226` tests across `21` modules in `backend/api/tests/` plus `backend/core/test_config.py`
- **Passed:** `226`
- **Failed:** `0`
- **Skipped:** `0`
- **Duration:** `252.924s`
- **Pre-checks:** `manage.py check` (`0` issues), `manage.py makemigrations --check --dry-run` (`No changes detected`), `pip check` (`No broken requirements found.`)

### Frontend Full Suite (`npm test` / `npm run lint` / `npm run build`)
- **Clean install (`npm ci --no-audit --no-fund`):** `added 467 packages in 53s`
- **Type check (`npm run lint` / `tsc --noEmit`):** `0` errors
- **Vitest (`npm test`):** `13` test files passed (`13/13`), `119` tests passed (`119/119`), `0` failed, `0` skipped (`48.23s`)
- **Production build (`npm run build`):** `built in 4.78s` (`dist/` bundle + service worker generated)

---

## 3. Coverage Map by Domain

### Backend Test Modules (`21` files in `backend/api/tests/` + `backend/core/test_config.py`)

| Module | Covered Scope |
|---|---|
| `core/test_config.py` | Fail-closed production checks (`DEBUG`, `SECRET_KEY`, `ALLOWED_HOSTS`, `CORS_ALLOWED_ORIGINS`, `DATABASE_URL`, `SESSION_COOKIE_SECURE`) vs. SQLite dev mode |
| `test_authorization.py` | Tenant isolation across AI and upload-intent endpoints (`vistoriador`, tenant `admin`, tenantless `admin`, global `superuser`) and zero error-message secret leakage in HTTP `500` |
| `test_cross_tenant_security.py` | Cross-tenant isolation on `InspectionViewSet` (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `create-exit`, `refresh-photo-urls`, `download_pdf`) and tenant immutability |
| `test_cross_inspection_security.py` | Anti-IDOR nested UUID checks (`Section`, `InspectionItem`, `Photo`) and `storage_key` ownership/format validation |
| `test_upload_intent.py` | `POST /api/photos/upload-intent/` MIME, `10 MB` size, extension sanitization, idempotency, concluded-inspection lock, and tenant scoping |
| `test_storage_adapter.py` | `get_photo_bytes`, `generate_presigned_get`, unknown provider errors, and S3 failure handling (no silent fallback to Base64) |
| `test_storage_lifecycle.py` | `pre_delete` → `PendingStoragePurge` signal, transaction rollback safety, `storage_cleanup` command (`--dry-run`, orphan GC, key re-use recovery, max retries) |
| `test_storage_security.py` | Unit tests for `validate_storage_key()` prefix enforcement and path-traversal rejection |
| `test_serializers_storage.py` | Presigned URL representation, non-persistence in DB, mixed legacy/cloud coexistence, unauthenticated/cross-tenant non-generation |
| `test_abuse_protection.py` | Base64 validation, image dimension/decompression-bomb rejection, DRF burst throttling (`429` + `Retry-After`), and concurrent job limit (`5` per tenant) |
| `test_ai_guardrails.py` & `test_delta_guardrails_v2.py` | `PROHIBITED_TERMS` filter, status/severity coercion, context mismatch detection, `comparacao_possivel=False` gate, and `desgaste_natural` constraints |
| `test_ai_usage_ledger.py` | DeepSeek primary vs. Gemini fallback routing, independent `DEEPSEEK_API_KEY` execution, shared `correlation_id`, unique `attempt_id`, token/cost accounting, and ledger fault isolation |
| `test_analyze_exit_photo.py` | Exit-photo `view_key` pairing (`no_match`, `paired`, `ambiguous`), `ai_evidence_insufficient` flags, human status preservation (`status=None`), and content-hash idempotency |
| `test_ai_analyze_exit_photo_idempotency.py` | `AIProcessingJob` concurrency, retry/reanalyze generations, zombie TTL recovery (`180s`), `close_old_connections()` in non-atomic context, and 4-thread `Barrier` concurrency (`TransactionTestCase`) |
| `test_ai_pdf_storage.py` | `ai_job_runner` + `pdf_generator` reading from both legacy Base64 and mocked R2 storage |
| `test_pdf_export_and_optimization.py` | ReportLab PDF rendering (50-photo stress test, portrait/landscape, PNG alpha compositing, EXIF/corrupted/missing placeholders, pagination, dynamic tenant header/footer, non-leakage on 500) |
| `test_photo_analysis_and_refresh_urls.py` | `Photo.analysis_status` defaults/serialization, derived `InspectionItemSerializer.analysis_status`, and `refresh-photo-urls` token refresh + tenant isolation |
| `test_exit_cloning.py` | `create-exit` atomic cloning, entry baseline snapshot, photo non-cloning, and `409 Conflict` duplicate prevention |
| `test_inspection_code_generation.py` | Sequential `VST-<SLUG>-NNNN/AA` generation across deletions, multi-tenant isolation, and collision avoidance |
| `test_inspection_lifecycle.py` | End-to-end inspection creation, listing, detail retrieval, update without duplication, and tenant isolation |
| `test_seed_demo.py` | Idempotency of `seed_demo` command and production-mode refusal (`CommandError`) |

*(All `21` modules in `backend/api/tests/` plus `backend/core/test_config.py` = `22` modules total.)*

### Frontend Test Suites (`13` files, `119` tests)
- `services/photoStorageService.test.ts` (`24` tests): offline `PENDING` state, `activeUploads` deduplication, S3 `PUT` failure handling, `ensureDraftInspection` ordering, `saveInspectionToCloud` validation.
- `services/sessionAndInactivity.test.ts` (`15` tests): `sessionStorage`-only token persistence, `localStorage` cleanup, 30-min inactivity expiration across sleep/suspend, and single-flight refresh on `401`.
- `components/layout/HeaderExport.test.tsx`, `components/inspection/SectionsManagerConcurrency.test.tsx`, `hooks/useInspectionReportLifecycle.test.tsx`, `hooks/useInspectionReportResumption.test.tsx`, `pages/AdminDashboard.test.tsx`, `pages/ExitInspectionPage.test.tsx`, `services/aiVisionService.test.ts`, `services/imageOptimizer.test.ts`, `utils/imageNormalization.test.ts`, `tests/regressionPhase6.test.tsx`, `tests/secondInspectionUpload.test.tsx`.

---

## 4. Test Scope & Known Limitations

- **Mocked external services:** Gemini (`google.genai.Client`), DeepSeek (`openai.OpenAI`), Cloudflare R2 (`boto3.client` / `moto`), IndexedDB (`idb-keyval`), and browser `fetch` are mocked/emulated. These tests verify application logic, contracts, error handling, and security rules—not live third-party API availability or visual AI accuracy. Additionally, `InspectionViewSet._verify_storage_keys` returns early when `'test' in sys.argv`, bypassing live R2 `HEAD` checks during test execution.
- **Controlled SQLite concurrency tests (no PostgreSQL substitution):** Django tests run against shared-cache in-memory SQLite (`TransactionTestCase` with `threading.Barrier(4)` and `@patch` mocks in `test_ai_analyze_exit_photo_idempotency.py`). These controlled tests verify `get_or_create_job()` idempotency, SQLite lock retries, and `close_old_connections()` lifecycle rules, but **do not replace real PostgreSQL concurrency tests** (`SELECT ... FOR UPDATE`, MVCC row locking, and multi-worker `UniqueConstraint` races against a live PostgreSQL server).
- **No browser E2E runner:** UI flows are tested via React Testing Library (`jsdom`) rather than Playwright/Cypress against a running Django server.
