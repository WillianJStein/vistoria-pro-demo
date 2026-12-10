# System Architecture

This document describes the verified architecture of **Vistoria Pro** as implemented in this codebase.

---

## 1. High-Level Architecture

Vistoria Pro is organized as a two-tier monorepo:
- **`frontend/`**: React 19 Single-Page Application (SPA) with TypeScript, Vite 6, Tailwind CSS v4, React Router v7, and PWA support (`vite-plugin-pwa`), using IndexedDB (`idb-keyval`) for offline inspection drafts.
- **`backend/`**: Django 6.1.1 + Django REST Framework 3.18.1 API serving JWT-authenticated REST endpoints, orchestrating direct-to-R2 uploads, executing AI analysis workflows, and rendering PDF reports via ReportLab.

```mermaid
flowchart TB
    subgraph Client["Frontend (React 19 + TypeScript + Vite PWA)"]
        UI["Pages & Components<br/>(Login, Dashboards, InspectionForm, ExitInspectionPage)"]
        State["useInspectionReport Hook + AuthContext"]
        IDB["IndexedDB (idb-keyval)<br/>Offline Drafts & Local Blobs"]
        ImgNorm["imageNormalization.ts<br/>(EXIF + 2560px JPEG + SHA-256)"]
        HTTP["apiClient.ts (fetchWithAuth)<br/>Session Storage + Auto Refresh"]
        UI --> State
        State <--> IDB
        State --> ImgNorm
        State --> HTTP
    end

    subgraph Backend["Backend (Django 6.1 + DRF)"]
        Auth["SimpleJWT Auth<br/>(/api/auth/login, /refresh)"]
        Views["api/views.py<br/>(InspectionViewSet + Function Views)"]
        Ser["api/serializers.py<br/>(Nested UUID Upsert + IDOR Check)"]
        AI["api/ai_service.py<br/>(Prompts, Schemas, Guardrails, Ledger)"]
        Jobs["api/services/ai_job_runner.py<br/>(Daemon Threads + Idempotency)"]
        Storage["api/storage_adapter.py<br/>(boto3 Presigned PUT/GET + Base64 Fallback)"]
        PDF["api/pdf_generator.py<br/>(ReportLab + Pillow EXIF)"]
        Views --> Ser
        Views --> AI
        Views --> Jobs
        Jobs --> AI
        Jobs --> Storage
        Views --> Storage
        Views --> PDF
    end

    subgraph External["External Services & Persistence"]
        DB["Database<br/>(SQLite dev / PostgreSQL prod)"]
        R2["Cloudflare R2 / S3 Bucket"]
        Gemini["Google Gemini API"]
        DeepSeek["DeepSeek API"]
    end

    HTTP -->|"/api/* (JWT Bearer)"| Auth
    HTTP -->|"/api/* (JWT Bearer)"| Views
    Client -->|"Presigned PUT (Direct Binary Upload)"| R2
    Views --> DB
    Ser --> DB
    Jobs --> DB
    AI --> DB
    Storage <--> R2
    AI -->|"Individual + Delta Fallback"| Gemini
    AI -->|"Delta Primary"| DeepSeek
```

---

## 2. Frontend Architecture (`frontend/src/`)

| Module | Responsibility |
|---|---|
| `App.tsx` | Configures React Router v7 routes (`/login`, `/dashboard`, `/admin`, `/vistoria/nova`, `/vistoria/:id`, `/vistoria/editar/:id`, `/vistoria/buscar-saida`, `/vistoria/saida/:entryId`) wrapped in `ToastProvider`, `AuthProvider`, and `ReportProvider`. |
| `contexts/AuthContext.tsx` & `services/sessionManager.ts` | Manages JWT access/refresh tokens in memory and `sessionStorage` (explicitly clearing legacy `localStorage` entries), enforces a 30-minute real-time inactivity timeout (`visibilitychange`, `focus`, user input events), and prevents concurrent token refresh loops via a singleton promise. |
| `services/apiClient.ts` | `fetchWithAuth` attaches `Authorization: Bearer <token>`, checks inactivity expiration before requests, and automatically retries once after `refreshAccessToken()` on HTTP `401`. |
| `hooks/useInspectionReport.ts` | Central state machine for entry inspection drafting: auto-saves drafts to IndexedDB (`vistoria_draft_<id>`), guarantees server draft registration (`ensureDraftInspection`) before requesting upload intents, queues/resumes pending photo uploads on reconnect, and triggers individual AI analysis. |
| `services/inspectionService.ts` | Maps frontend `camelCase` models (`InspectionReport`) to backend `snake_case` payloads (`mapReportToBackend` / `mapBackendToReport`), validates photo upload completion before saving (`validatePhotosBeforeSave`), and exposes `refreshPhotoUrls` and safe DRF error extraction (`extractDRFErrorMessage`). |
| `pages/ExitInspectionPage.tsx` | Specialized workflow for exit inspections: clones/loads exit inspection linked to entry inspection, enforces `view_key` selection per capture, invokes `POST /api/ai/analyze-exit-photo/`, and polls `GET /api/ai/jobs/<id>/` with exponential backoff and `Retry-After` support on `429`. |
| `services/aiVisionService.ts` | Client wrapper for `/api/ai/analyze-image/`, `/api/ai/analyze-delta/`, `/api/ai/analyze-exit-photo/`, and `/api/ai/jobs/<id>/`, enforcing a `4 * 1024 * 1024` char Base64 payload ceiling (`validateImagePayload`) after normalization via `services/imageOptimizer.ts`. |

---

## 3. Backend Architecture (`backend/`)

### 3.1 Configuration & Environment Validation (`backend/core/settings.py`)
Environment configuration distinguishes `ENVIRONMENT=development` from `ENVIRONMENT=production`:
- **Production (`IS_PRODUCTION=True`)** fails fast on startup if `DEBUG=True`, `SECRET_KEY` is missing, `ALLOWED_HOSTS` is missing or `*`, `CORS_ALLOWED_ORIGINS` is missing or `*`, `DATABASE_URL` is missing, or `STORAGE_PROVIDER=r2` lacks `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, or `AWS_S3_ENDPOINT_URL`.
- **Database parsing (`parse_db_url`)** selects `django.db.backends.sqlite3` for `sqlite://` URLs (default in development) and `django.db.backends.postgresql` for `postgres://` / `postgresql://` URLs.

### 3.2 Data Model (`backend/api/models.py`)

All **17** concrete models in `backend/api/models.py` (16 inheriting directly from `models.Model` plus `CustomUser` inheriting from `AbstractUser`) use `UUIDField` primary keys (`id`):

```mermaid
erDiagram
    Tenant ||--o{ CustomUser : "employs"
    Tenant ||--o{ Inspection : "owns"
    Tenant ||--o{ AIUsageLedger : "accounts"
    CustomUser ||--o{ Inspection : "inspects"
    CustomUser ||--o{ InspectionItem : "confirms"
    Inspection ||--o{ Inspection : "linked_entry_inspection"
    Inspection ||--o{ Section : "contains"
    Inspection ||--o{ FurnitureItem : "tracks"
    Inspection ||--o{ GeneralCommentTopic : "has"
    GeneralCommentTopic ||--o{ GeneralCommentPoint : "lists"
    Inspection ||--o{ Witness : "signed_by"
    Inspection ||--o{ MeterReading : "records"
    Inspection ||--o{ KeyAndControl : "tracks"
    Inspection ||--o{ AIAnalysisLog : "logs"
    Inspection ||--o{ AIProcessingJob : "dispatches"
    Inspection ||--o{ AIUsageLedger : "bills"
    Section ||--o{ InspectionItem : "contains"
    InspectionItem ||--o{ InspectionItem : "linked_entry_item"
    InspectionItem ||--o{ Photo : "evidenced_by"
    InspectionItem ||--o{ DeltaAnalysis : "compared_in"
    InspectionItem ||--o{ AIAnalysisLog : "audited_in"
    InspectionItem ||--o{ AIProcessingJob : "queued_for"
    Photo ||--o{ MeterReading : "evidences"
    Photo ||--o{ DeltaAnalysis : "entry_or_exit_photo"
    Photo ||--o{ AIAnalysisLog : "analyzed_in"
    Photo ||--o{ AIProcessingJob : "processed_by"
    DeltaAnalysis ||--o{ AIAnalysisLog : "recorded_in"
    DeltaAnalysis ||--o{ AIProcessingJob : "produced_by"
    AIAnalysisLog ||--o{ AIProcessingJob : "resolves"
    AIAnalysisLog ||--o{ AIUsageLedger : "billed_in"
    AIProcessingJob ||--o{ AIUsageLedger : "tracks_attempts"
    PendingStoragePurge
```

*(Note: `PendingStoragePurge` intentionally holds no foreign key to `Photo` so `CASCADE` deletions do not erase pending storage keys; `api/signals.py` enqueues `storage_key` strings via `pre_delete`.)*

Key domain invariants:
- **`Inspection.generate_inspection_code(tenant)`**: Runs inside `transaction.atomic()` with `select_for_update()` to compute `Max('inspection_number') + 1` per tenant/year and checks for uniqueness collisions (`VST-<SLUG>-NNNN/AA`).
- **`InspectionItem`**: In exit inspections, stores entry baseline snapshots (`entry_status`, `entry_description`, `linked_entry_item`) separately from AI suggestions (`ai_suggested_status`, `ai_suggested_description`, `ai_evidence_insufficient`) and human-confirmed values (`status`, `description`, `confirmed_by`, `confirmed_at`).
- **`PendingStoragePurge`**: Populated via `pre_delete` Django signal (`api/signals.py`) whenever a `Photo` with a `storage_key` is deleted (individually or via cascade) and drained by `python manage.py storage_cleanup`.

### 3.3 REST Endpoints (`backend/api/urls.py` & `backend/core/urls.py`)

Django also exposes `/admin/` (`django.contrib.admin` themed with `django-unfold`). Application REST endpoints are mounted under `/api/`:

| Method & Path | Handler | Purpose |
|---|---|---|
| `POST /api/auth/login/` | `CustomTokenObtainPairView` | Login via username or case-insensitive email; returns JWT pair + user/tenant metadata |
| `POST /api/auth/refresh/` | `TokenRefreshView` | Refreshes JWT access token |
| `GET, POST /api/inspections/` | `InspectionViewSet` | Lists tenant-scoped inspections (`InspectionListSerializer`, `?type=&search=`) or creates/upserts full nested inspection (`InspectionSerializer`; returns `403` on foreign existing draft UUID) |
| `GET, PUT, PATCH, DELETE /api/inspections/<id>/` | `InspectionViewSet` | Retrieves, updates (incremental UUID sync), or deletes an inspection (`404` on foreign-tenant IDs via `get_queryset()` scoping) |
| `GET /api/inspections/<id>/download_pdf/` | `InspectionViewSet.download_pdf` | Generates server-side PDF via ReportLab with integrity headers |
| `POST /api/inspections/<id>/refresh-photo-urls/` | `InspectionViewSet.refresh_photo_urls` | Re-signs temporary `GET` URLs for stored `storage_key`s |
| `POST /api/inspections/<id>/create-exit/` | `InspectionViewSet.create_exit` | Atomically clones an `entrada` inspection into a new `saida` draft (`409` if open exit exists) |
| `POST /api/photos/upload-intent/` | `photo_upload_intent` | Creates `Photo` row if absent (idempotent on retry) and issues presigned `PUT` URL to R2/S3 |
| `POST /api/ai/analyze-image/` | `ai_analyze_image` | Synchronous individual photo analysis (base64 or `photo_id`) |
| `POST /api/ai/analyze-delta/` | `ai_analyze_delta` | Synchronous pairwise base64 Delta comparison |
| `POST /api/ai/analyze-exit-photo/` | `ai_analyze_exit_photo` | Exit photo capture + `view_key` pairing + idempotent async `AIProcessingJob` dispatch |
| `GET /api/ai/jobs/<uuid:job_id>/` | `ai_jobs_status` | Polls `AIProcessingJob` progress and retrieves final result or error |

---

## 4. End-to-End Request & Data Flow

1. **Inspection Drafting & Photo Upload:** Client normalizes image (`imageNormalization.ts`: up to `40 MB`/`40 MP` input → `<= 2560px` JPEG + `SHA-256`) → ensures draft exists on backend (`ensureDraftInspection`) → requests `upload-intent` (`<= 10 MB` metadata guard) → uploads binary directly to R2 via presigned `PUT` → saves inspection metadata (`POST /api/inspections/` or `PUT /api/inspections/<id>/`), where backend verifies `storage_key` format (anti-IDOR) and performs `HEAD` verification against R2 (`_verify_storage_keys`, skipped during `'test' in sys.argv`).
2. **Exit Inspection & Delta Analysis:** Inspector creates exit inspection via `create-exit` → captures exit photo with mandatory `view_key` → `ai_analyze_exit_photo` checks entry item photos with matching `view_key` (`0` = no match, `1` = paired for Delta, `>= 2` = ambiguous, skips Delta) → creates `AIProcessingJob` rows and spawns daemon background threads → frontend polls `ai_jobs_status` until completion.
3. **PDF Export:** Frontend verifies all local photos are `COMPLETED` with `storage_key` (`Header.tsx`) → saves latest inspection state → downloads PDF from `download_pdf`, which fetches bytes via `storage_adapter.get_photo_bytes`, transposes EXIF, resizes to `1200px`, embeds JPEG streams, and renders an integrity warning box if any photo is pending or unreachable.
