<div align="center">

<img src="frontend/public/favicon.svg" alt="Vistoria Pro Logo" width="72" height="72" />

# Vistoria Pro

### Multi-Tenant Real Estate Inspection SaaS with Offline-First Capture, Direct Cloudflare R2 Storage & Guardrailed AI Delta Analysis

<p>
  <img src="https://img.shields.io/badge/Python-3.12%2B-3776AB?style=for-the-badge&logo=python&logoColor=white" alt="Python 3.12+" />
  <img src="https://img.shields.io/badge/Django-6.1-092E20?style=for-the-badge&logo=django&logoColor=white" alt="Django 6.1" />
  <img src="https://img.shields.io/badge/DRF-3.18-A30000?style=for-the-badge&logo=django&logoColor=white" alt="Django REST Framework 3.18" />
  <img src="https://img.shields.io/badge/React-19-20232A?style=for-the-badge&logo=react&logoColor=61DAFB" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-5.8-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript 5.8" />
  <img src="https://img.shields.io/badge/Vite-6-646CFF?style=for-the-badge&logo=vite&logoColor=white" alt="Vite 6" />
</p>

<p>
  <img src="https://img.shields.io/badge/Storage-Cloudflare%20R2-F38020?style=flat-square&logo=cloudflare&logoColor=white" alt="Cloudflare R2" />
  <img src="https://img.shields.io/badge/AI-Gemini%20%2B%20DeepSeek-4285F4?style=flat-square&logo=googlegemini&logoColor=white" alt="Gemini and DeepSeek" />
  <img src="https://img.shields.io/badge/Backend%20Tests-226%20passing%20(mocked)-2EA44F?style=flat-square" alt="Backend Tests 226 passing" />
  <img src="https://img.shields.io/badge/Frontend%20Tests-119%20passing-2EA44F?style=flat-square" alt="Frontend Tests 119 passing" />
  <img src="https://img.shields.io/badge/TypeScript%20Lint-0%20errors-2EA44F?style=flat-square" alt="TypeScript 0 errors" />
</p>

<p>
  <a href="#why-vistoria-pro">Overview</a> •
  <a href="#architecture-at-a-glance">Architecture</a> •
  <a href="#ai--guardrails-pipeline">AI &amp; Guardrails</a> •
  <a href="#engineering-audit--defects-fixed">Audit Highlights</a> •
  <a href="#quick-start-local-demo">Quick Start</a> •
  <a href="#automated-testing">Tests</a> •
  <a href="#documentation-hub">Docs</a>
</p>

</div>

> [!NOTE]
> **Demonstration Repository Scope:** This is a sanitized, standalone demonstration repository prepared for technical evaluation. All real credentials, production databases, private images, customer PII, and proprietary branding have been removed or replaced with fictional demonstration fixtures.

---

## Why Vistoria Pro?

Rental property handovers frequently trigger disputes between landlords, tenants, and agencies due to incomplete room checklists, corrupted mobile photos, inconsistent descriptions, and missing side-by-side evidence comparing move-in (*entrada*) vs. move-out (*saída*) state.

**Vistoria Pro** implements this inspection workflow end-to-end as a multi-tenant SaaS application:

| Domain Pillar | Implemented Engineering Solution |
|---|---|
| **Multi-Tenant SaaS & RBAC** | Tenant-scoped isolation (`Tenant`, `CustomUser` with `admin` / `vistoriador` roles + global `is_superuser`), fail-closed `_has_tenant_access()`, and atomic `VST-<SLUG>-NNNN/AA` coding across **17 UUID-keyed Django models**. |
| **Offline-First & Cloudflare R2** | Deterministic client-side image normalization (`<= 40 MB` input → `<= 2560px` JPEG, manual EXIF rotation + stripping, `SHA-256` hash), IndexedDB draft persistence (`idb-keyval`), presigned `PUT`/`GET` R2 transfers (`boto3`), anti-IDOR `storage_key` validation, and deferred purge GC (`PendingStoragePurge`). |
| **Guardrailed Dual-Provider AI** | Individual photo pathology analysis via **Google Gemini** (`google-genai` Structured Outputs) and Entry-vs-Exit **Delta comparison** via **DeepSeek** primary (`openai` SDK) with automatic Gemini fallback, deterministic post-processing guardrails, idempotent async jobs, and token/cost telemetry (`AIUsageLedger`). |
| **Server-Side Audit PDF** | **ReportLab** A4 generator (`GET /api/inspections/<id>/download_pdf/`) with Pillow EXIF transposition, `1200px` image optimization, dynamic tenant headers/footers, missing-photo integrity placeholders, and `X-PDF-Total-Photos` / `X-PDF-Missing-Photos` response headers. |

---

## Architecture at a Glance

```mermaid
flowchart LR
    subgraph Client["Frontend PWA · React 19 + TypeScript + Vite 6"]
        UI["Dashboards & Forms<br/>(Entry & Exit Workflows)"]
        IDB["IndexedDB (idb-keyval)<br/>Offline Drafts & Blobs"]
        Norm["imageNormalization.ts<br/>EXIF · <=2560px JPEG · SHA-256"]
        UI --> IDB
        UI --> Norm
    end

    subgraph Backend["Backend REST API · Django 6.1 + DRF 3.18"]
        API["JWT Auth · InspectionViewSet<br/>Upload Intent · AI Endpoints"]
        Jobs["ai_job_runner.py<br/>Idempotent Daemon Jobs"]
        AI["ai_service.py<br/>Prompts · Guardrails · Ledger"]
        Storage["storage_adapter.py<br/>boto3 Presigned PUT/GET"]
        PDF["pdf_generator.py<br/>ReportLab + Pillow"]
        API --> Jobs --> AI
        API --> AI
        API --> Storage
        API --> PDF
    end

    subgraph Cloud["Persistence & External Providers"]
        DB["SQLite (dev) / PostgreSQL (prod)"]
        R2["Cloudflare R2 / S3 Bucket"]
        GEM["Google Gemini API"]
        DS["DeepSeek API"]
    end

    UI -->|"/api/* (JWT Bearer + Vite Proxy)"| API
    UI -->|"Presigned PUT (Direct Binary Upload)"| R2
    API --> DB
    Jobs --> DB
    AI --> DB
    Storage <--> R2
    AI -->|"Individual + Delta Fallback"| GEM
    AI -->|"Delta Primary"| DS
```

<details>
<summary><strong>Explore Complete Tech Stack Matrix</strong></summary>

| Layer | Verified Technologies in Codebase |
|---|---|
| **Backend** | Python `3.12+` (verified on `3.14.0`), Django `6.1.1`, Django REST Framework `3.18.1`, `djangorestframework-simplejwt` `5.5.1`, `django-cors-headers` `4.9.0`, `django-unfold` `0.108.0` |
| **Frontend** | React `19`, TypeScript `5.8`, Vite `6`, Tailwind CSS `v4` (`@tailwindcss/vite`), React Router `v7`, `vite-plugin-pwa`, `idb-keyval`, `lucide-react`, `framer-motion` / `motion` |
| **Database** | SQLite (default local development) · PostgreSQL via `DATABASE_URL` (`psycopg[binary]`, enforced in `ENVIRONMENT=production`) |
| **Object Storage** | Cloudflare R2 / S3-compatible object storage via `boto3` (`AWS_QUERYSTRING_EXPIRE=900s` default) |
| **AI Providers** | Google Gemini (`google-genai`) · DeepSeek (`openai` SDK targeting `https://api.deepseek.com`) |
| **PDF & Imaging** | Backend: `reportlab` `5.0.1`, `Pillow` `12.3.0` · Frontend: HTML5 Canvas + `jsPDF` (legacy client helper retained; primary export is server-side) |
| **Testing** | Backend: Django `TestCase` / `TransactionTestCase`, `unittest.mock`, `moto`, `pypdf` · Frontend: `vitest`, `@testing-library/react`, `jsdom` |

</details>

---

## AI & Guardrails Pipeline

1. **Entry-to-Exit Cloning & Pairing:** `POST /api/inspections/<id>/create-exit/` atomically snapshots entry baseline fields (`entry_status`, `entry_description`, `linked_entry_item`) without cloning entry photos and returns `409 Conflict` if an open exit inspection already exists. On exit photo upload (`POST /api/ai/analyze-exit-photo/`), photos are matched by camera angle (`view_key`):
   - `0` matches → individual analysis only (`no_match`)
   - `1` match → individual + pairwise **Delta Analysis** (`paired`)
   - `>= 2` matches → individual analysis only + `ambiguity_warning` (`ambiguous`)
2. **Deterministic Guardrails (`api/ai_service.py`):**
   - Regex blocklist (`PROHIBITED_TERMS`) strips legal/blame/structural assertions (`locatário`, `culpa`, `indenização`, `dano estrutural`, etc.) and coerces uncertain outputs to `"N/A"` / `"indeterminado"`.
   - Status/severity consistency coercion, Portuguese stopword-filtered `item_context_mismatch` detection, and automatic `requires_human_review=True` on provider fallback.
   - **Human-in-the-loop invariant:** AI suggestions populate `ai_suggested_*` and `DeltaAnalysis` only — confirmed `InspectionItem.status` and `description` are never overwritten by AI.

See [docs/AI_INTEGRATION.md](docs/AI_INTEGRATION.md) for schemas, prompt versions, zombie recovery (`180s` TTL), and `AIUsageLedger` accounting.

---

## Engineering Audit & Defects Fixed

During technical auditing and hardening of this codebase, concrete architectural, security, and concurrency defects were diagnosed, patched, and locked down with regression tests:

| Finding | Root Cause Fixed | Verification |
|---|---|---|
| **Cross-Tenant Admin Privilege Escalation** | `ai_analyze_image` & `ai_analyze_delta` treated tenant `admin` users identically to `is_superuser`. Replaced with fail-closed `_has_tenant_access()`, isolating tenant admins strictly to their own tenant. | [`test_authorization.py`](backend/api/tests/test_authorization.py) · [`test_cross_tenant_security.py`](backend/api/tests/test_cross_tenant_security.py) |
| **Raw Exception Exposure in HTTP 500s** | AI views returned `str(e)` to clients and had a duplicate unreachable `except Exception`. Replaced with server-side `exc_info=True` logging and generic client errors. | [`test_authorization.py`](backend/api/tests/test_authorization.py) |
| **Premature `GEMINI_API_KEY` Coupling** | `analyze_image_delta` required `GEMINI_API_KEY` before trying primary `deepseek-flash`. Decoupled keys so DeepSeek runs independently and Gemini is only needed for fallback. | [`test_ai_usage_ledger.py`](backend/api/tests/test_ai_usage_ledger.py) |
| **Thread DB Hygiene & SQLite Lock Contention** | Background worker threads lacked `close_old_connections()`, and concurrent SQLite `TransactionTestCase` inserts hit `OperationalError` table locks before `IntegrityError`. Added atomic-safe `close_old_connections()` and bounded lock retries. | [`test_ai_analyze_exit_photo_idempotency.py`](backend/api/tests/test_ai_analyze_exit_photo_idempotency.py) |

---

## Quick Start (Local Demo)

### Prerequisites
- **Python** `3.12+` (verified on `3.14.0`) and **Node.js** `20+` (`npm`)
- **No external API keys required** to start the UI, log in with demo accounts, explore seeded inspections, export PDFs, or run all automated test suites.

### 1. Backend Setup (`http://127.0.0.1:8000`)

<details open>
<summary><strong>Windows (PowerShell) &amp; Linux/macOS Commands</strong></summary>

```bash
cd backend
python -m venv .venv

# Windows (PowerShell):
.\.venv\Scripts\Activate.ps1
# Linux / macOS:
# source .venv/bin/activate

pip install -r requirements-dev.txt
cp .env.example .env        # PowerShell alias for Copy-Item; safe local SQLite defaults
python manage.py migrate
python manage.py seed_demo  # Dev-only (refuses ENVIRONMENT=production)
python manage.py runserver 8000
```

</details>

### 2. Frontend Setup (`https://localhost:3000`)

```bash
cd frontend
npm ci
npm run dev
```

Open **`https://localhost:3000`** in your browser *(accept the self-signed dev HTTPS certificate used by `@vitejs/plugin-basic-ssl` for local camera/PWA APIs; Vite proxies `/api/*` directly to `http://127.0.0.1:8000`)*.

### Demo Credentials Created by `seed_demo`

| Role | Email *(or Username)* | Default Dev Password | Seeded Tenant & Sample Data |
|---|---|---|---|
| **Tenant Admin** | `admin@vistoria.com` *(`admin_demo`)* | `Demo@2026!` | `Imobiliária Vistoria Pro Demo` (`slug="DEMO"`) |
| **Inspector** | `vistoriador@vistoria.com` *(`vistoriador_demo`)* | `Demo@2026!` | `VST-DEMO-0001/26` (Entry) & `VST-DEMO-0002/26` (Exit + `DeltaAnalysis`) |

*(Override the dev password anytime via `python manage.py seed_demo --demo-password ...` or `DEMO_USER_PASSWORD`.)*

---

## Automated Testing

All tests run **100% offline** using `unittest.mock`, `moto`, `pypdf`, and Vitest/`jsdom` mocks—no live Gemini, DeepSeek, PostgreSQL, or R2 accounts required.

| Suite | Command | Verified Result |
|---|---|---|
| **Django Checks & Migrations** | `python manage.py check && python manage.py makemigrations --check --dry-run` | `0` issues · `No changes detected` |
| **Backend Full Suite** | `python manage.py test -v 2` | **`226` / `226` passing** (`22` modules, `252.924s`, SQLite) |
| **Frontend Type Check** | `npm run lint` (`tsc --noEmit`) | **`0` errors** |
| **Frontend Unit & UI Tests** | `npm test` (`vitest run`) | **`119` / `119` passing** (`13` files, `48.23s`) |
| **Frontend Production Build** | `npm run build` (`vite build`) | **Built in `4.78s`** |

> [!TIP]
> **Windows Low-Memory Tip:** If running Node tests in a memory-constrained Windows environment, prefix `npm ci` / `npm test` with `NODE_OPTIONS=--max-old-space-size=384`. `frontend/vite.config.ts` already configures `pool: 'threads'` and `maxWorkers: 1` to avoid parallel worker memory spikes.

---

## External Integrations & Security Summary

| Integration | Purpose | Behavior When Unconfigured in Local Demo |
|---|---|---|
| **Google Gemini (`google-genai`)** | Individual photo inspection & Delta fallback | Returns `400` (`analyze-image`) or job `failed` when invoked without `GEMINI_API_KEY` |
| **DeepSeek (`openai` SDK)** | Primary provider for Entry-vs-Exit Delta comparison | Skipped cleanly when `DEEPSEEK_API_KEY` is empty; falls back to Gemini if configured |
| **Cloudflare R2 (`boto3`)** | Direct browser `PUT` uploads & `15 min` presigned `GET` reads | `upload-intent` returns `500` without `R2_*` credentials; seeded/legacy Base64 flows & PDF export still run locally |
| **ViaCEP** | Optional Brazilian postal code (`CEP`) auto-fill | Fails gracefully in UI without blocking manual address entry |

> [!IMPORTANT]
> **Security Posture & Known Limitations:**
> - **Fail-closed production config:** `ENVIRONMENT=production` raises `ValueError` on startup if `DEBUG=True`, `SECRET_KEY` is empty, `ALLOWED_HOSTS`/`CORS_ALLOWED_ORIGINS` are `*` or missing, `DATABASE_URL` is absent, or `R2_*` credentials are incomplete.
> - **Known limitations:** Background AI tasks use `threading.Thread(daemon=True)` (in-process, relying on a `180s` zombie TTL instead of Celery/Redis); `InspectionViewSet` nested reads currently incur N+1 queries; SQLite concurrency tests are controlled simulations and do not replace PostgreSQL MVCC testing; `photo_upload_intent` (`<= 10 MB`) lacks a client pre-check and signed S3 `Content-Length` condition; external integrations use mocks in tests; no independent penetration test, CI pipeline, or `LICENSE` file is included in this demo release.

---

## Directory Structure

<details>
<summary><strong>Click to expand repository layout (136 tracked files)</strong></summary>

```text
vistoria-pro-demo/
├── .env.example                 # Root environment template (no real secrets)
├── .gitignore
├── README.md
├── docs/
│   ├── ARCHITECTURE.md          # System & ER diagrams (17 models), endpoints, flows
│   ├── STORAGE_AND_OFFLINE.md   # Image normalization, IndexedDB, limits, and Cloudflare R2
│   ├── AI_INTEGRATION.md        # Gemini/DeepSeek routing, prompts, guardrails, ledger
│   ├── SECURITY.md              # Auth, RBAC, 403/404 isolation matrix, gaps & backlog
│   ├── TESTING.md               # Verified test results, module map, mock boundaries
│   ├── DECISIONS.md             # Engineering decisions & scalability trade-offs
│   └── PROJECT_OVERVIEW.md      # Technical presentation & audit summary
├── backend/
│   ├── .env.example             # Backend environment template
│   ├── manage.py
│   ├── requirements.txt         # Runtime Python dependencies
│   ├── requirements-dev.txt     # Test/development dependencies
│   ├── core/                    # Settings, root URLs (/admin, /api), WSGI/ASGI, config tests
│   └── api/
│       ├── models.py            # 17 UUID-keyed domain, AI audit, job, ledger & purge models
│       ├── views.py             # ViewSets, AI endpoints, upload-intent, ReportLab download
│       ├── serializers.py       # Nested UUID upsert + validate_storage_key anti-IDOR
│       ├── ai_service.py        # Gemini/DeepSeek clients, v2 prompts, guardrails, ledger
│       ├── storage_adapter.py   # S3/R2 client, presigned URLs, Base64 adapter
│       ├── pdf_generator.py     # Server-side ReportLab PDF generator
│       ├── validators.py        # Base64 & image dimension/decompression-bomb guards
│       ├── throttles.py         # Burst/sustained DRF rate limiting
│       ├── signals.py           # pre_delete signal queuing PendingStoragePurge
│       ├── services/            # ai_job_runner.py (daemon thread + idempotency)
│       ├── management/commands/ # seed_demo.py, storage_cleanup.py
│       ├── migrations/          # 0001..0016
│       └── tests/               # 21 backend test modules
└── frontend/
    ├── index.html
    ├── package.json
    ├── package-lock.json
    ├── tsconfig.json
    ├── vite.config.ts
    ├── public/
    │   └── favicon.svg
    └── src/
        ├── App.tsx              # React Router v7 routes & role-protected guards
        ├── types/               # TypeScript domain contracts
        ├── contexts/            # AuthContext, ReportContext, ToastContext
        ├── hooks/               # useInspectionReport (IndexedDB sync), useDarkMode
        ├── pages/               # LoginPage, Dashboards, ExitInspectionSearch & Page
        ├── components/          # Inspection sections, Header, UI modals
        ├── services/            # apiClient, sessionManager, photoStorageService, aiVisionService
        ├── utils/               # Deterministic EXIF/resize/SHA-256 normalization
        └── tests/               # Regression & workflow test suites
```

</details>

---

## Documentation Hub

| Document | Focus |
|---|---|
| [Architecture Overview](docs/ARCHITECTURE.md) | Two-tier architecture, 17-model ER diagram, REST endpoints, and request lifecycles |
| [Storage & Offline-First Image Flow](docs/STORAGE_AND_OFFLINE.md) | `40 MB` → `10 MB` pipeline limits, GIF handling divergence, IndexedDB, R2, and orphan GC |
| [AI Integration & Guardrails](docs/AI_INTEGRATION.md) | Gemini & DeepSeek routing, prompts, blocklists, idempotency, zombie recovery, and ledger |
| [Security & Multi-Tenant Model](docs/SECURITY.md) | `_has_tenant_access`, real `403`/`404`/`400` behavior, anti-IDOR keys, and pending hardening |
| [Testing & Verification](docs/TESTING.md) | Full offline suite metrics (`226` backend + `119` frontend), SQLite caveats, and mock scope |
| [Technical Decisions & Trade-Offs](docs/DECISIONS.md) | Daemon threads vs. Celery, SQLite vs. PostgreSQL, server-side PDF, and N+1 roadmap |
| [Project Overview](docs/PROJECT_OVERVIEW.md) | Concise engineering evaluation summary & defect-resolution log |
