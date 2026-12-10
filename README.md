# Vistoria Pro — Multi-Tenant Real Estate Inspection SaaS

**Vistoria Pro** is a full-stack SaaS platform for managing residential and commercial rental property inspections (*entry* and *exit* inspections), featuring offline-first mobile capture, deterministic client-side image normalization, direct-to-object-storage uploads via **Cloudflare R2**, automated visual inspection and entry-vs-exit comparison (*Delta Analysis*) powered by **Google Gemini** and **DeepSeek**, and server-side **PDF** report generation.

> **Repository scope:** This is a sanitized, standalone demonstration repository prepared for technical evaluation. All real credentials, customer data, and proprietary branding have been removed or replaced with fictional demonstration fixtures.

---

## Problem Solved

Rental property handovers frequently lead to disputes between landlords, tenants, and property management agencies due to incomplete checklists, lost photos, inconsistent descriptions, and difficulty comparing an item's condition between move-in (*entrada*) and move-out (*saida*).

Vistoria Pro addresses this workflow end-to-end by:
1. Enforcing structured, room-by-room (`Section` → `InspectionItem` → `Photo`) evidence capture with multi-tenant isolation.
2. Supporting offline drafting in IndexedDB for field inspectors working in areas with poor connectivity.
3. Pairing move-out photos with corresponding move-in photos by camera angle (`view_key`) and running AI-assisted visual analysis with strict deterministic guardrails (human-in-the-loop: AI never overwrites confirmed inspection statuses).
4. Producing auditable A4 PDF inspection reports on the backend, explicitly flagging pending or inaccessible photos instead of silently omitting them.

---

## Key Features

- **Multi-Tenant SaaS & RBAC:** Tenant-scoped isolation (`Tenant`, `CustomUser` with `admin` and `vistoriador` roles, plus global `is_superuser` support) and atomic sequential inspection codes (`VST-<SLUG>-NNNN/AA`).
- **Entry & Exit Inspection Lifecycle:** Atomic cloning of entry inspections (`POST /api/inspections/<id>/create-exit/`) preserving entry baseline state (`entry_status`, `entry_description`, `linked_entry_item`) while preventing duplicate open exit inspections (`409 Conflict`).
- **Offline-First & Direct Cloud Storage:**
  - Client-side EXIF orientation correction, resizing (`max 2560px`), JPEG compression, and `SHA-256` hashing (`content_hash`).
  - IndexedDB draft persistence (`idb-keyval`) with deduplicated upload workflows.
  - Presigned `PUT` upload intents and short-lived presigned `GET` URLs (`15 min` default) backed by Cloudflare R2 / S3 (`boto3`), plus deferred deletion queue (`PendingStoragePurge` + `storage_cleanup` command).
- **AI Visual Analysis & Delta Comparison:**
  - **Individual photo analysis:** Google Gemini (`google-genai`) with Structured Outputs and sequential model fallback.
  - **Comparative Delta analysis (Entry vs. Exit):** DeepSeek (`deepseek-flash` via OpenAI-compatible SDK) as primary provider with automatic fallback to Gemini.
  - Deterministic post-processing guardrails blocking legal/blame/structural claims, enforcing status/severity consistency, and flagging context mismatches or insufficient visual evidence.
  - Full audit trail (`AIAnalysisLog`), idempotent background job tracking (`AIProcessingJob`), and token/cost accounting (`AIUsageLedger`).
- **PDF Report Generation:** Server-side ReportLab generator with EXIF handling, image downscaling (`1200px`), numbered headers/footers configured dynamically per tenant, integrity placeholders for missing photos, and audit response headers (`X-PDF-Total-Photos`, `X-PDF-Missing-Photos`).
- **Session & Security Hardening:** JWT authentication (`simplejwt`), `sessionStorage`/in-memory token storage, 30-minute real-time inactivity timeout, strict `storage_key` anti-IDOR validation, and rate limiting on AI endpoints.

---

## Tech Stack

| Layer | Technologies Used (Verified in Codebase) |
|---|---|
| **Backend** | Python 3.14, Django 6.1.1, Django REST Framework 3.18.1, `djangorestframework-simplejwt` 5.5.1, `django-cors-headers` 4.9.0, `django-unfold` 0.108.0 |
| **Frontend** | React 19, TypeScript 5.8, Vite 6.2, Tailwind CSS v4 (`@tailwindcss/vite`), React Router v7, `vite-plugin-pwa`, `idb-keyval`, `lucide-react`, `framer-motion` / `motion` |
| **Database** | SQLite (default local development) and PostgreSQL via `DATABASE_URL` (`psycopg[binary]`, required in production) |
| **Object Storage** | Cloudflare R2 / S3-compatible object storage via `boto3` |
| **AI Providers** | Google Gemini (`google-genai`) and DeepSeek (`openai` SDK targeting `https://api.deepseek.com`) |
| **PDF & Imaging** | Backend: `reportlab` 5.0.1, `Pillow` 12.3.0. Frontend: HTML5 Canvas + `jsPDF` (legacy client helper retained, primary export is server-side) |
| **Testing** | Backend: Django `TestCase` / `TransactionTestCase`, `unittest.mock`, `moto`, `pypdf`. Frontend: `vitest`, `@testing-library/react`, `jsdom` |

---

## Architecture Overview

```mermaid
flowchart LR
    SPA["React 19 + Vite PWA<br/>(IndexedDB Offline Drafts)"] -->|"HTTPS / JWT + /api proxy"| API["Django + DRF REST API"]
    SPA -->|"Presigned PUT (Direct Upload)"| R2["Cloudflare R2 / S3 Bucket"]
    API -->|"ORM (SQLite dev / PostgreSQL prod)"| DB["Relational Database"]
    API -->|"Presigned PUT/GET & Bytes Read"| R2
    API -->|"Individual & Fallback Analysis"| GEM["Google Gemini API"]
    API -->|"Primary Delta Analysis"| DS["DeepSeek API"]
    API -->|"ReportLab PDF Stream"| SPA
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for detailed component diagrams and data flows.

---

## Directory Structure

```text
vistoria-locacao-demo/
├── .env.example                 # Root environment template (no real secrets)
├── .gitignore
├── README.md
├── docs/
│   ├── ARCHITECTURE.md          # System architecture, DB schema, and flows
│   ├── STORAGE_AND_OFFLINE.md   # Image normalization, IndexedDB, and Cloudflare R2
│   ├── AI_INTEGRATION.md        # Gemini/DeepSeek routing, prompts, guardrails, and logs
│   ├── SECURITY.md              # Auth, multi-tenant isolation, IDOR protection, risks
│   ├── TESTING.md               # Test suites, commands, results, and mock boundaries
│   ├── DECISIONS.md             # Technical decisions and architectural trade-offs
│   └── PROJECT_OVERVIEW.md      # Technical summary for engineering evaluation
├── backend/
│   ├── .env.example             # Backend-specific environment template
│   ├── manage.py
│   ├── requirements.txt         # Runtime/production Python dependencies
│   ├── requirements-dev.txt     # Test/development dependencies (includes -r requirements.txt)
│   ├── core/                    # Django settings, root URLs, WSGI/ASGI, config tests
│   └── api/
│       ├── models.py            # 17 domain, AI audit, job, ledger, and purge models
│       ├── views.py             # REST ViewSets, AI endpoints, upload intent, PDF export
│       ├── serializers.py       # Nested UUID upsert + storage_key IDOR validation
│       ├── ai_service.py        # Gemini/DeepSeek clients, prompts, guardrails, ledger
│       ├── storage_adapter.py   # S3/R2 client, presigned URLs, legacy base64 adapter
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
        ├── App.tsx              # Router & role-protected routes
        ├── types/               # TypeScript domain contracts
        ├── contexts/            # AuthContext, ReportContext, ToastContext
        ├── hooks/               # useInspectionReport (offline/sync state), useDarkMode
        ├── pages/               # LoginPage, AdminDashboard, InspectorDashboard, ExitInspection*
        ├── components/          # Inspection sections, layout Header, UI modals
        ├── services/            # apiClient, sessionManager, photoStorageService, aiVisionService, inspectionService
        ├── utils/               # Deterministic EXIF/resize/SHA-256 normalization
        └── tests/               # Regression suites
```

---

## Prerequisites

- **Python** `3.12+` (verified on Python `3.14.0`)
- **Node.js** `20+` and `npm` (verified on Node `v24.12.0`)
- *(Optional for live external integrations)*:
  - Google Gemini API key (`GEMINI_API_KEY`)
  - DeepSeek API key (`DEEPSEEK_API_KEY`)
  - Cloudflare R2 bucket and S3 API credentials (`R2_*`)
  - PostgreSQL instance (`DATABASE_URL`) — SQLite is used automatically in local development when `DATABASE_URL` is omitted or set to `sqlite:///db.sqlite3`.

---

## Installation & Configuration

### 1. Backend Setup

```bash
cd backend
python -m venv .venv

# Windows (PowerShell)
.\.venv\Scripts\Activate.ps1
# Linux / macOS
# source .venv/bin/activate

pip install -r requirements-dev.txt
```

Create `backend/.env` from the template:

```bash
cp .env.example .env
```

Edit `backend/.env` for local development. For offline/mocked exploration, no external API keys are required (`ENVIRONMENT=development`, `DEBUG=True`, `DATABASE_URL=sqlite:///db.sqlite3`). To enable live AI analysis or R2 uploads, fill in `GEMINI_API_KEY`, `DEEPSEEK_API_KEY`, and `R2_*` variables in `backend/.env` (never commit `.env`).

Apply database migrations and optionally load fictional demo data:

```bash
python manage.py migrate
python manage.py seed_demo
```

`seed_demo` only runs when `DEBUG=True` and `ENVIRONMENT != 'production'`. It creates:
- Fictional tenant: `Imobiliária Vistoria Pro Demo` (`slug="DEMO"`)
- Demo admin user: `admin@vistoria.com` (default dev password `Demo@2026!`, overridable via `--demo-password` or `DEMO_USER_PASSWORD`)
- Demo inspector user: `vistoriador@vistoria.com`
- One completed entry inspection (`VST-DEMO-0001/26`) and one linked exit inspection (`VST-DEMO-0002/26`) with a sample `DeltaAnalysis` record.

### 2. Frontend Setup

```bash
cd frontend
npm ci
```

---

## Running Locally

Start both servers in separate terminals:

**Terminal 1 — Django Backend (`http://127.0.0.1:8000`):**
```bash
cd backend
# Activate .venv first
python manage.py runserver 8000
```

**Terminal 2 — React + Vite Frontend (`https://localhost:3000`):**
```bash
cd frontend
npm run dev
```

Vite proxies `/api/*` requests to `http://127.0.0.1:8000` (configured in `frontend/vite.config.ts`). Note that `@vitejs/plugin-basic-ssl` serves the local dev server over HTTPS with a self-signed certificate so browser camera/PWA APIs can be tested locally.

---

## Running Automated Tests

All automated tests run **offline** using `unittest.mock`, `moto`, and Vitest mocks — no external API keys, network access, or R2 buckets are required.

**Backend (Django + config tests):**
```bash
cd backend
python manage.py check
python manage.py makemigrations --check --dry-run
python manage.py test -v 2
```

**Frontend (TypeScript check + Vitest + production build):**
```bash
cd frontend
npm run lint
npm test
npm run build
```

> **Windows low-memory tip:** If running in a constrained Windows environment (~600 MB free commit memory), set `NODE_OPTIONS=--max-old-space-size=384` before `npm ci` / `npm test`. `frontend/vite.config.ts` is already configured with `pool: 'threads'` and `maxWorkers: 1` to avoid parallel worker heap exhaustion.

See [docs/TESTING.md](docs/TESTING.md) for verified execution counts and coverage details.

---

## External Integrations

| Integration | Purpose | Behavior When Unconfigured |
|---|---|---|
| **Google Gemini (`google-genai`)** | Individual photo pathology analysis & fallback for Delta comparison | Returns `400` / job failure when invoked without `GEMINI_API_KEY` |
| **DeepSeek (`openai` SDK)** | Primary provider for Delta (Entry vs. Exit) visual comparison | Skipped automatically when `DEEPSEEK_API_KEY` is empty; falls back to Gemini if configured |
| **Cloudflare R2 (`boto3`)** | Direct browser `PUT` photo uploads & signed `GET` reads (`15 min` TTL) | `upload-intent` returns `500` if R2 credentials/endpoint are missing; legacy Base64 photos still work for local PDF/AI testing |
| **ViaCEP** | Optional Brazilian postal code (`CEP`) auto-fill in `MetadataForm` | Fails gracefully in UI without blocking manual address entry |

---

## Security Notes

- Production mode (`ENVIRONMENT=production`) fails closed on startup if `DEBUG=True`, `SECRET_KEY` is missing, `ALLOWED_HOSTS` is `*`/empty, `CORS_ALLOWED_ORIGINS` is `*`/empty, `DATABASE_URL` is absent, or R2 configuration is incomplete.
- Multi-tenant authorization is enforced via `_has_tenant_access()` and queryset scoping: tenant `admin` users cannot access, modify, upload to, analyze, or export inspections belonging to other tenants; only `is_superuser=True` holds global access.
- See [docs/SECURITY.md](docs/SECURITY.md) for the complete security model and known gaps.

---

## Known Limitations

- **In-process background threads:** `AIProcessingJob` execution uses `threading.Thread(daemon=True)` rather than a distributed task queue (Celery/RQ). Jobs interrupted by a server restart rely on a 180-second zombie TTL for recovery on retry.
- **Query optimization:** `InspectionViewSet` nested reads (`sections` → `items` → `photos` → `delta_analyses`) do not yet use full `prefetch_related` / `annotate` optimization (N+1 queries on large inspections).
- **Automated tests vs. live providers:** All test assertions against Gemini, DeepSeek, and Cloudflare R2 use mocks (`unittest.mock`) and do not verify live third-party API contracts.
- **No automated CI pipeline or license file** is included in this demonstration copy.

---

## Documentation Index

- [Architecture Overview](docs/ARCHITECTURE.md)
- [Storage & Offline-First Image Flow](docs/STORAGE_AND_OFFLINE.md)
- [AI Integration & Guardrails](docs/AI_INTEGRATION.md)
- [Security & Multi-Tenant Model](docs/SECURITY.md)
- [Testing & Verification](docs/TESTING.md)
- [Technical Decisions & Trade-Offs](docs/DECISIONS.md)
- [Project Overview (Evaluation Summary)](docs/PROJECT_OVERVIEW.md)
