<div align="center">

# Security Architecture & Hardening

**Multi-Tenant Isolation, Session Lifecycle, Upload Anti-IDOR Controls & Hardening Backlog**

<p>
  <a href="../README.md">← Back to README</a> •
  <a href="#1-secrets--fail-closed-environment-configuration">Secrets</a> •
  <a href="#2-authentication--session-lifecycle">Auth &amp; Session</a> •
  <a href="#3-multi-tenant-authorization--isolation-model">403 vs. 404 Matrix</a> •
  <a href="#4-upload-storage--input-validation-controls">Upload &amp; Anti-IDOR</a> •
  <a href="#5-implemented-controls-vs-pending-recommendations">Controls vs. Gaps</a>
</p>

</div>

> [!IMPORTANT]
> **Audit Scope Notice:** **No independent third-party security audit, formal SAST/DAST scanning pipeline, or penetration test (pentest) has been conducted on this system.** All security claims in this repository reflect direct code inspection and automated offline unit/integration tests executed in Django and Vitest.

---

## 1. Secrets & Fail-Closed Environment Configuration

- Real secrets are **never** stored in source code or committed to Git. [`.gitignore`](../.gitignore) excludes `.env`, `.env.*`, `*.sqlite3`, `*.db`, `*.pem`, and `*.key`, preserving only [`.env.example`](../.env.example) and [`backend/.env.example`](../backend/.env.example).
- External credentials (`SECRET_KEY`, `DATABASE_URL`, `GEMINI_API_KEY`, `DEEPSEEK_API_KEY`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_ACCOUNT_ID`) reside strictly on the server via environment variables (`backend/core/settings.py`).

### Production Startup Guards (`ENVIRONMENT=production`)

When `IS_PRODUCTION=True`, Django fails closed on boot by raising `ValueError` if any required invariant is violated:

| Guard | Enforced Production Requirement | Security Header / Cookie Setting Enabled |
|---|---|---|
| `DEBUG` | Must not be `True` | `SESSION_COOKIE_SECURE = True` |
| `SECRET_KEY` | Must be non-empty | `CSRF_COOKIE_SECURE = True` |
| `ALLOWED_HOSTS` | Must be explicit (never empty or `*`) | `SECURE_CONTENT_TYPE_NOSNIFF = True` |
| `CORS_ALLOWED_ORIGINS` | Must be explicit (never empty or `*`) | `X_FRAME_OPTIONS = 'DENY'` |
| `DATABASE_URL` | Required (PostgreSQL via `psycopg[binary]`) | Optional `SECURE_SSL_REDIRECT` & `SECURE_HSTS_SECONDS` |
| `STORAGE_PROVIDER=r2` | `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, and `AWS_S3_ENDPOINT_URL` required | Private bucket + signed URLs only |

---

## 2. Authentication & Session Lifecycle

| Layer | Implementation Details |
|---|---|
| **Backend (`settings.py`)** | DRF global `DEFAULT_PERMISSION_CLASSES` is `IsAuthenticated` with `JWTAuthentication` (`djangorestframework_simplejwt`). Configured lifetimes: `ACCESS_TOKEN_LIFETIME = 1 day`, `REFRESH_TOKEN_LIFETIME = 7 days` (`SIMPLE_JWT`). |
| **Frontend Storage (`sessionManager.ts`)** | Access and refresh tokens live strictly in **memory and `sessionStorage`** — never `localStorage` (legacy `localStorage` keys are actively cleared on init, login, and logout). |
| **Inactivity Timeout (`sessionManager.ts`)** | Real-time **30-minute** limit (`INACTIVITY_TIMEOUT_MS`) tracking user input events and recalculating wall-clock elapsed time on `visibilitychange` and `focus` so mobile screen-lock suspension cannot bypass expiration. |
| **Single-Flight Refresh (`apiClient.ts`)** | HTTP `401` triggers one shared `refreshAccessToken()` promise (`fetchWithAuth`) to prevent concurrent refresh storms across parallel UI calls. |

---

## 3. Multi-Tenant Authorization & Isolation Model

Each agency is represented by a `Tenant` (`UUIDField`), and users (`CustomUser`) carry a `tenant` foreign key, a `role` (`admin` or `vistoriador`), and Django's `is_superuser` flag.

```mermaid
flowchart TD
    Req["Authenticated API Request<br/>(JWT Bearer)"] --> Type{"Route Type?"}
    Type -->|"InspectionViewSet<br/>(/api/inspections/&lt;id&gt;/...)"| QS["get_queryset() scopes by user.tenant<br/>(qs.none() if tenantless non-superuser)"]
    QS -->|"Foreign or tenant=None ID"| R404["404 Not Found<br/>(hides resource existence)"]
    Type -->|"POST /api/inspections/<br/>(draft upsert by UUID)"| Upsert{"Existing ID in<br/>another tenant?"}
    Upsert -->|"Yes (non-superuser)"| R403a["403 Forbidden<br/>(PermissionDenied)"]
    Type -->|"Explicit Lookup Views<br/>(AI &amp; upload-intent)"| Lookup{"UUID exists?"}
    Lookup -->|"No"| R404b["404 Not Found"]
    Lookup -->|"Yes"| Access{"_has_tenant_access()"}
    Access -->|"False"| R403b["403 Forbidden<br/>(zero DB/AI state changes)"]
```

### Real Endpoint HTTP Matrix (`401` vs. `403` vs. `404` vs. `400`)

Isolation behavior differs intentionally across routes depending on whether filtering occurs at the DRF queryset layer or via explicit object lookup:

| Endpoint / Flow | Unauthenticated | Missing / Non-Existent UUID | Cross-Tenant or Unauthorized Access | Validation / Scope Mismatch |
|---|---|---|---|---|
| `GET /api/inspections/` | `401` | — | `200 OK` *(only caller's tenant rows; empty for tenantless non-superusers)* | — |
| `GET / PUT / PATCH / DELETE /api/inspections/<id>/` | `401` | `404` | **`404 Not Found`** *(via `get_queryset()` scoping)* | `400` *(nested UUID / `storage_key` tampering)* |
| `download_pdf`, `refresh-photo-urls`, `create-exit` | `401` | `404` | **`404 Not Found`** *(via `get_queryset()` scoping)* | `400` / `409` *(e.g. exit already exists)* |
| `POST /api/inspections/` *(upsert with existing `"id"`)* | `401` | — | **`403 Forbidden`** *(`InspectionSerializer.create()` raises `PermissionDenied`)* | `400` *(nested UUID / `storage_key` tampering)* |
| `POST /api/ai/analyze-image/` | `401` | `404` *(`inspection_id` / `photo_id`)* | **`403 Forbidden`** *(`_has_tenant_access()`)* | `400` *(`photo_id` outside `inspection_id`, bad Base64)* |
| `POST /api/ai/analyze-delta/` | `401` | `404` *(`inspection_id`)* | **`403 Forbidden`** *(`_has_tenant_access()`)* | `400` / `413` *(validation / size)* |
| `POST /api/ai/analyze-exit-photo/` | `401` | `404` *(`exit_item_id` / `photo_id`)* | **`403 Forbidden`** *(`_has_tenant_access()`)* | `400` *(inspection `type != 'saida'`)* |
| `GET /api/ai/jobs/<uuid:job_id>/` | `401` | `404` *(`job_id`)* | **`403 Forbidden`** *(`_has_tenant_access()`)* | — |
| `POST /api/photos/upload-intent/` | `401` | `404` *(`draft_inspection_id` / new-photo `item_id`)* | **`403 Forbidden`** *(foreign tenant, `tenant=None`, `status='concluida'`, mismatched `photo_id`/`item_id`)* | `400` *(bad UUID, MIME, or `file_size > 10 MB`)* |

**Role & Ownership Rules:**
- **Tenant `admin` (`is_superuser=False`) & `vistoriador`:** Strictly scoped to their own `user.tenant`.
- **Tenantless non-superusers (`user.tenant=None`, `is_superuser=False`):** Zero access to inspections, upload intents, or AI endpoints.
- **Global superusers (`is_superuser=True`):** Exclusive global cross-tenant access.
- **Immutable `tenant` ownership:** `InspectionSerializer.update()` pops `tenant` so clients cannot reassign ownership via `POST`, `PUT`, or `PATCH`.
- **Nested UUID Cross-Inspection Guards:** Updates verify that incoming `Section`, `InspectionItem`, `Photo`, `GeneralCommentTopic`, `GeneralCommentPoint`, `FurnitureItem`, and `Witness` UUIDs belong to the target `Inspection` (rolling back atomically on `400`).

---

## 4. Upload, Storage & Input Validation Controls

| Control Layer | Implemented Behavior |
|---|---|
| **Anti-IDOR `storage_key`** | `photo_upload_intent` generates keys strictly as `tenant/<tenant_id>/inspection/<inspection_id>/photo/<photo_id>.<ext>`, ignoring client-supplied `tenant_id` and stripping `.`, `/`, `\` from `extension`. `InspectionSerializer` enforces `validate_storage_key()`, rejects `..`, `://`, `?`, duplicate keys, and client-forged `storage_provider` values. |
| **Payload & Image Guards** | `DATA_UPLOAD_MAX_MEMORY_SIZE = 10 MB`. `PhotoUploadIntentSerializer` permits `image/jpeg`, `image/png`, `image/webp`, `image/gif` and `1 byte <= file_size <= 10 MB` *(note: browser UI rejects GIF earlier inside `imageNormalization.ts`)*. `validate_base64_image` (`api/validators.py`) caps Base64 strings (`<= 12 MB`), decoded bytes (`<= 8 MB`), and dimensions (`4096x4096`) via Pillow `img.verify()`. |
| **EXIF Metadata Stripping** | Frontend `normalizeImageForUpload` re-encodes images onto an RGB canvas before upload, stripping EXIF tags (including GPS coordinates). |
| **Private Bucket & Signed URLs** | Buckets remain private; `storage_adapter` issues presigned `PUT` and `GET` URLs (`900s` default via `AWS_QUERYSTRING_EXPIRE`). |
| **Rate Limiting (`throttles.py`)** | AI endpoints apply `BurstRateThrottle` (`20/min`) and `SustainedRateThrottle` (`300/hour`) per user (`429` + `Retry-After`). `ai_analyze_exit_photo` also caps active `processing`/`queued` `AIProcessingJob`s at `5` per tenant (`429`). |
| **Safe Error Responses** | `ai_analyze_image`, `ai_analyze_delta`, `ai_analyze_exit_photo`, `ai_jobs_status`, `photo_upload_intent`, and `download_pdf` log errors server-side and return generic client messages without exposing stack traces, paths, or SDK exceptions. |

---

## 5. Implemented Controls vs. Pending Recommendations

### 5.1 Implemented Controls (Verified in Codebase & Offline Tests)
- Fail-closed production boot checks in [`backend/core/settings.py`](../backend/core/settings.py)
- Centralized `_has_tenant_access()` + queryset tenant isolation + nested UUID/IDOR checks
- Client `sessionStorage`/in-memory JWT storage (clearing `localStorage`) + 30-min wall-clock inactivity expiration
- Anti-IDOR `storage_key` validation, Pillow decompression-bomb guards, EXIF stripping, DRF throttling, and sanitized HTTP `500` payloads

### 5.2 Pending Hardening & Known Gaps (Not Yet Implemented)

| Area | Current State / Limitation | Pending Production Recommendation |
|---|---|---|
| **XSS & CSP defense-in-depth** | JWTs reside in `sessionStorage` + JS memory (mitigates persistence across browser restarts vs. `localStorage`, but remains readable by JS if an XSS vector were ever introduced); no `Content-Security-Policy` header is configured. | Add strict `Content-Security-Policy` headers at reverse proxy/CDN, maintain React auto-escaping, avoid `dangerouslySetInnerHTML`, or migrate to `HttpOnly; Secure; SameSite` cookies behind a same-origin gateway. |
| **Token revocation & TTL** | `SIMPLE_JWT` uses a `1 day` access TTL and `7 day` refresh TTL without `rest_framework_simplejwt.token_blacklist` or `ROTATE_REFRESH_TOKENS`. Logout clears client state only. | Enable `token_blacklist` + refresh rotation and shorten access token lifetime (e.g., `15–30 min`) before public production launch. |
| **Shared rate-limit cache** | DRF throttling uses Django's default in-memory `LocMemCache`, so counters are per-process across workers. | Configure Redis (`django.core.cache.backends.redis.RedisCache`) in multi-worker production so rate limits apply globally. |
| **Presigned `PUT` size bounds** | `generate_presigned_put()` signs `ContentType` (`900s`) without signing `ContentLength` / `content-length-range`; `photo_upload_intent` validates declared `file_size`, and `photoStorageService.ts` lacks a pre-intent `<= 10 MB` Blob check. | Add client Blob size pre-check, bind `ContentLength` or `content-length-range` conditions at signing time, and assert `content_length <= 10 MB` on `HEAD` verification (`verify_cloud_object`). |
| **Test-mode `HEAD` bypass** | `InspectionViewSet._verify_storage_keys` skips `verify_cloud_object` when `'test' in sys.argv`. | Validate live R2 `HEAD` verification and strict bucket CORS (`PUT` from exact frontend origin only, zero public read/list) in staging. |
| **Dev HTTPS & CORS defaults** | Local dev uses `@vitejs/plugin-basic-ssl` and defaults to `ALLOWED_HOSTS=['*']` / `CORS_ALLOW_ALL_ORIGINS=True` when `ENVIRONMENT=development`. | Always deploy behind TLS termination (HTTPS) with `ENVIRONMENT=production`, explicit origin allowlists, `SECURE_SSL_REDIRECT=True`, and `SECURE_HSTS_SECONDS`. |

---

## 6. Security Test Coverage References

- [`backend/core/test_config.py`](../backend/core/test_config.py) — Fail-closed production settings & dev SQLite defaults
- [`backend/api/tests/test_authorization.py`](../backend/api/tests/test_authorization.py) — Tenant isolation across AI/upload endpoints & HTTP `500` non-leakage
- [`backend/api/tests/test_cross_tenant_security.py`](../backend/api/tests/test_cross_tenant_security.py) — `InspectionViewSet` `404`/`403` isolation, tenant immutability, PDF & exit isolation
- [`backend/api/tests/test_cross_inspection_security.py`](../backend/api/tests/test_cross_inspection_security.py) — Nested UUID hijacking & `storage_key` anti-IDOR (`400` rollback)
- [`backend/api/tests/test_upload_intent.py`](../backend/api/tests/test_upload_intent.py) & [`test_storage_security.py`](../backend/api/tests/test_storage_security.py) — Upload-intent validation, traversal rejection & key binding
- [`backend/api/tests/test_abuse_protection.py`](../backend/api/tests/test_abuse_protection.py) — Base64 bounds, decompression-bomb protection, `429` throttling & 5-job limit
- [`frontend/src/services/sessionAndInactivity.test.ts`](../frontend/src/services/sessionAndInactivity.test.ts) — `sessionStorage`-only JWTs, `localStorage` purge & 30-min real-time expiration
