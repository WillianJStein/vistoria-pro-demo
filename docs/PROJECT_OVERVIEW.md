# Project Overview — Technical Presentation

This overview summarizes the engineering scope, technical contributions, architecture, real defects identified and resolved, and roadmap of **Vistoria Pro** for technical reviewers.

---

## 1. Problem & Product Scope

Rental property inspections require structured room-by-room documentation (`entrada` at move-in and `saida` at move-out), reliable photo capture under poor field connectivity, objective comparison against move-in condition, and legally defensible PDF reports.

**Vistoria Pro** implements this workflow as a multi-tenant SaaS application built with **Django 6.1 / DRF**, **React 19 / TypeScript / Vite**, **Cloudflare R2**, **Google Gemini**, and **DeepSeek**.

---

## 2. Developer Technical Contributions

- **Full-Stack Domain Modeling & Multi-Tenancy:** Designed and implemented 17 UUID-based Django models (`Tenant`, `CustomUser`, `Inspection`, `Section`, `InspectionItem`, `Photo`, `DeltaAnalysis`, `AIAnalysisLog`, `AIProcessingJob`, `AIUsageLedger`, `PendingStoragePurge`, `GeneralCommentTopic`, `GeneralCommentPoint`, `FurnitureItem`, `Witness`, `MeterReading`, `KeyAndControl`) and atomic tenant-scoped sequential coding (`VST-<SLUG>-NNNN/AA`).
- **Offline-First Mobile Capture & R2 Storage:** Built deterministic client-side image normalization (manual EXIF orientation parsing, `2560px` JPEG scaling, `SHA-256` hashing), IndexedDB draft persistence/resumption, direct browser-to-R2 presigned `PUT` uploads, anti-IDOR `storage_key` validation, and safe deferred deletion (`PendingStoragePurge` + `storage_cleanup`).
- **AI Engineering & Guardrails:** Implemented dual-provider AI pipelines (Gemini individual + fallback chain; DeepSeek primary + Gemini fallback for Delta comparison), versioned prompts (`v2`), strict structured schemas, deterministic post-processing guardrails (prohibited-language filter, status/severity coercion, context mismatch detection), idempotent background jobs with zombie recovery, and token/cost telemetry (`AIUsageLedger`).
- **Server-Side PDF Reporting:** Replaced fragile client-side PDF memory usage with a ReportLab pipeline supporting EXIF rotation, image downscaling (`1200px`), dynamic tenant headers, and explicit integrity alerts for missing photos.
- **AI-Assisted Engineering with Human Verification:** Used AI coding tools as an accelerator while auditing generated code critically—identifying and fixing security bypasses, test fragilities, dependency mismatches, and concurrency edge cases through reproducible tests.

---

## 3. Real Problems Found & Resolved During Engineering Audit

During preparation and security hardening of this repository, the following concrete issues were diagnosed in the codebase and fixed with regression tests:

1. **Multi-Tenant Admin Privilege Escalation (`backend/api/views.py`):**
   - *Finding:* `ai_analyze_image` and `ai_analyze_delta` evaluated `is_admin = user.is_superuser or user.role == 'admin'`, allowing a tenant-scoped `admin` user from Tenant B to read/analyze/mutate inspections and photos belonging to Tenant A.
   - *Fix:* Centralized fail-closed `_has_tenant_access(user, target_tenant)` restricting global access strictly to `user.is_superuser`, and added regression tests verifying zero DB/AI state changes.
   - *Real Endpoint Status Behavior (`403` vs. `404`):* Isolation semantics remain faithful to each layer rather than being artificially homogenized:
     - **Queryset-scoped `InspectionViewSet` routes** (`GET/PUT/PATCH/DELETE /api/inspections/<id>/`, `download_pdf`, `refresh-photo-urls`, `create-exit`) filter via `get_queryset()`, so foreign-tenant or `tenant=None` IDs return **`404 Not Found`** without disclosing record existence.
     - **`POST /api/inspections/` draft upsert** looks up an existing `"id"` in `InspectionSerializer.create()` and raises `PermissionDenied` (**`403 Forbidden`**) if it belongs to another tenant or `tenant=None` (non-superuser); nested cross-inspection UUID tampering returns **`400 Bad Request`**.
     - **Explicit-lookup endpoints** (`ai_analyze_image`, `ai_analyze_delta`, `ai_analyze_exit_photo`, `ai_jobs_status`, `photo_upload_intent`) return **`404 Not Found`** when the target ID does not exist and **`403 Forbidden`** when an existing foreign-tenant or unauthorized resource is targeted (plus `400` on validation errors). See [docs/SECURITY.md](SECURITY.md) for the complete matrix.
2. **Internal Exception Leakage in HTTP 500 Responses (`backend/api/views.py`):**
   - *Finding:* `ai_analyze_image`, `ai_analyze_delta`, and `ai_analyze_exit_photo` returned raw `str(e)` in error JSON payloads, and `ai_analyze_delta` had a duplicate unreachable `except Exception` block.
   - *Fix:* Removed raw exception exposure to clients, logged full tracebacks server-side (`exc_info=True`), removed the dead `except` block, and added regression assertions checking secrets/paths do not leak.
3. **Premature Provider Key Coupling (`backend/api/ai_service.py`):**
   - *Finding:* `analyze_image_delta` raised `ValueError` for missing `GEMINI_API_KEY` before attempting the primary DeepSeek provider.
   - *Fix:* Decoupled key validation so DeepSeek executes independently when `DEEPSEEK_API_KEY` is present, requiring `GEMINI_API_KEY` only for fallback (covered by new unit tests).
4. **Background Thread Connection & SQLite Concurrency (`backend/api/services/ai_job_runner.py`):**
   - *Finding:* Daemon worker threads lacked `close_old_connections()`, and concurrent `get_or_create_job()` calls under SQLite `TransactionTestCase` hit table-level write lock `OperationalError` before `IntegrityError`.
   - *Fix:* Added guarded `close_old_connections()` at thread start/`finally` (preserving `TestCase` atomic blocks) and bounded lock retry on SQLite `OperationalError`, verified with 4-thread `Barrier` concurrency tests.
5. **Packaging & Fragile Test Fixes (`requirements.txt`, `package.json`, test suites):**
   - Added missing runtime packages (`boto3`, `openai`, `psycopg[binary]`), separated dev/test deps (`requirements-dev.txt`), added missing `framer-motion` in `frontend/package.json` while removing 9 unused packages, fixed `.env`-dependent tests (`@patch.dict`), replaced 2 empty `pass` tests in `test_serializers_storage.py`, and configured Vitest `pool: 'threads', maxWorkers: 1` for constrained Windows memory environments.

---

## 4. Key Trade-Offs & Roadmap

- **Daemon threads vs. Celery:** Chosen for zero-broker simplicity; production horizontal scaling requires migrating `run_ai_job_background` to a persistent queue (Celery/RQ/Cloud Tasks).
- **Queryset N+1 reads:** Adding `prefetch_related` / `annotate` to `InspectionViewSet` is the highest-impact performance improvement for large multi-room inspections.
- **PostgreSQL staging concurrency & live provider verification:** Automated suites run against controlled SQLite concurrency tests and mocked R2/Gemini/DeepSeek clients; end-to-end staging validation against live PostgreSQL MVCC (`SELECT ... FOR UPDATE`), live R2 `HEAD`/CORS checks, and CI pipelines (GitHub Actions running `226` backend + `119` frontend tests) is the next operational step.
- **Security hardening backlog:** Enabling `token_blacklist`, Redis-backed DRF throttling, CSP headers, signed `Content-Length` bounds on presigned `PUT`s, and performing an independent security review/pentest are recommended prior to multi-worker public production deployment.
