# Architectural Decisions & Trade-Offs

This document records the primary engineering decisions in **Vistoria Pro**, the trade-offs involved, and how each choice should evolve at larger scale.

---

## 1. Daemon Background Threads vs. Distributed Task Queue (Celery / RQ)

**Decision:** Exit-photo AI jobs (`AIProcessingJob`) run asynchronously via `threading.Thread(daemon=True)` in `backend/api/services/ai_job_runner.py`, with job state, idempotency constraints (`UniqueConstraint`), and a 180-second `ZOMBIE_TTL_SECONDS` stored in the relational database.

**Why:**
- Eliminates external broker infrastructure (Redis/RabbitMQ) and separate worker processes for local setup, field prototypes, and single-instance deployments.
- Keeps HTTP responses fast (`202 Accepted`) while avoiding holding database transaction locks during external AI API calls.
- Adds `close_old_connections()` at thread entry/exit (guarded by `connection.in_atomic_block`) to prevent stale DB connections outside Django's HTTP request lifecycle.

**Trade-offs & Limitations:**
- Daemon threads do **not** survive server restarts or container recycling; interrupted jobs remain in `processing` until `ZOMBIE_TTL_SECONDS` (`180s`) expires and a subsequent client call triggers recovery.
- Running multiple WSGI/ASGI worker processes without a shared external cache or worker queue increases per-process memory pressure and limits horizontal scaling.

**Evolution Path:** Replace `run_ai_job_background()` with a Celery/Dramatiq/Cloud Tasks dispatch while keeping the existing `AIProcessingJob` idempotency table and `GET /api/ai/jobs/<id>/` polling contract unchanged.

---

## 2. SQLite in Development vs. PostgreSQL in Production

**Decision:** `backend/core/settings.py` parses `DATABASE_URL`: it defaults to SQLite (`db.sqlite3`) when `ENVIRONMENT=development` and enforces an explicit `DATABASE_URL` (supporting `postgres://` / `postgresql://` via `psycopg[binary]`) when `ENVIRONMENT=production`.

**Why:**
- Zero-friction local onboarding and fast in-memory test execution without requiring a local PostgreSQL service.
- Production still runs on PostgreSQL for row-level locking (`select_for_update()` in `Inspection.generate_inspection_code`) and concurrent writes.

**Trade-offs & Limitations:**
- During multi-threaded testing on shared-cache in-memory SQLite (`TransactionTestCase` with `threading.Barrier(4)` in `test_ai_analyze_exit_photo_idempotency.py`), concurrent inserts into `AIProcessingJob` hit SQLite database/table-level write locks (`OperationalError: database table is locked`) before `IntegrityError`. A bounded 5-attempt retry on `"locked"` errors was added in `get_or_create_job()` so SQLite remains usable in local development and tests, whereas PostgreSQL handles row-level `UniqueConstraint` races natively.
- **`select_for_update()` and concurrency testing caveat:** `select_for_update()` is effectively a no-op under SQLite, and the automated concurrency tests in `test_ai_analyze_exit_photo_idempotency.py` are **controlled tests running on SQLite with mocked AI/storage providers**. They verify idempotency logic and lock-retry handling, but **do not replace real PostgreSQL concurrency and load testing** (MVCC row-locking, `SELECT ... FOR UPDATE` contention in `generate_inspection_code`, and multi-worker `UniqueConstraint` races) in a PostgreSQL staging environment.

---

## 3. Server-Side ReportLab PDF vs. Client-Side `jsPDF`

**Decision:** Primary PDF generation was moved to the backend (`backend/api/pdf_generator.py` via `GET /api/inspections/<id>/download_pdf/`), while the legacy frontend `frontend/src/services/pdfService.ts` (`jsPDF`) remains detached from `Header.tsx`.

**Why:**
- Client-side PDF assembly of 30–50 high-resolution photos caused out-of-memory crashes and inconsistent layout on mobile browsers (particularly iOS Safari).
- Server-side ReportLab streams optimized, EXIF-transposed JPEGs (`max 1200px`, quality `82`), enforces consistent pagination (`NumberedCanvas` with `Página X de Y`), dynamically renders tenant headers/footers, and emits explicit visual placeholders (`[UPLOAD PENDENTE]` / `[FOTO INDISPONÍVEL]`) plus audit headers (`X-PDF-Total-Photos`, `X-PDF-Missing-Photos`).

**Trade-offs:**
- Shifts CPU/RAM work for image resizing and PDF assembly to the Django server (each photo must be fetched from R2 via `get_photo_bytes` during export).
- Retaining `pdfService.ts` in the frontend bundle adds unused `jsPDF` dependencies until formally deprecated/removed.

---

## 4. Direct Browser-to-R2 Presigned Uploads vs. Proxying Through Django

**Decision:** Photos are normalized on the client (`imageNormalization.ts`) and uploaded directly to Cloudflare R2 via presigned `PUT` URLs (`POST /api/photos/upload-intent/`), then verified via `HEAD` (`_verify_storage_keys`) on inspection save.

**Why:**
- Keeps multi-megabyte binary uploads off Django WSGI/ASGI workers and within `DATA_UPLOAD_MAX_MEMORY_SIZE = 10 MB`.
- Preserves raw mobile camera compatibility while guaranteeing canonical JPEG dimensions (`<= 2560px`), EXIF stripping (privacy), and deterministic `SHA-256` content hashes.

**Trade-offs:**
- Requires strict anti-IDOR path enforcement (`validate_storage_key`) and a deferred purge/garbage-collection mechanism (`PendingStoragePurge` + `storage_cleanup`) for abandoned uploads or rolled-back transactions.
- Requires R2 bucket CORS configuration allowing `PUT` from the frontend origin.

---

## 5. Multi-Provider AI Routing (DeepSeek Primary for Delta + Gemini Fallback)

**Decision:** Individual photo analysis uses Google Gemini (`gemini-3.8-flash` fallback chain) with native Structured Outputs (`RESPONSE_SCHEMA`), whereas Delta comparison uses DeepSeek (`deepseek-flash` via OpenAI-compatible SDK) as primary and falls back to Gemini.

**Why:**
- Decouples Delta comparison from a single provider outage or rate limit while reusing the same `correlation_id` across attempts in `AIUsageLedger`.
- Enforces deterministic post-processing guardrails (`_validate_and_normalize_simple`, `_validate_and_normalize_delta`) regardless of which provider answered, and flags `requires_human_review=True` whenever fallback was used.

**Trade-offs:**
- Prompt engineering must accommodate both Gemini's schema enforcement and DeepSeek's `json_object` mode (where schema JSON is embedded in the system prompt).
- Synchronous `/api/ai/analyze-image/` and `/api/ai/analyze-delta/` remain blocking HTTP calls, whereas `/api/ai/analyze-exit-photo/` uses async polling.

---

## 6. Nested Serializer Upsert & Current N+1 Query Trade-Off

**Decision:** `InspectionSerializer` handles full nested updates (`sections` → `items` → `photos`, `general_comments`, `furniture_inventory`, `witnesses`) atomically using client-generated UUIDs.

**Why:**
- Enables offline-first drafting where sections, items, and photos are created locally on mobile devices with stable UUIDs before server sync.

**Trade-offs & Known Scalability Gap:**
- `InspectionViewSet.queryset` (`Inspection.objects.all().order_by('-created_at')`) does **not** currently apply `prefetch_related` (for `sections__items__photos`, `delta_analyses`, `linked_entry_item__photos`) or `annotate(Count('sections'))` for `InspectionListSerializer`.
- On inspections with many rooms and photos, listing and retrieving trigger N+1 SQL queries and multiple `PhotoSerializer.to_representation` presigned URL calculations. Adding `prefetch_related` and `annotate` is a straightforward next-step optimization.
