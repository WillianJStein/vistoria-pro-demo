# Security Architecture & Hardening

This document details the security controls implemented in Vistoria Pro, the multi-tenant isolation model, known limitations, and production deployment recommendations.

---

## 1. Secrets & Environment Management

- Real secrets are **never** stored in source code or committed to Git. `.gitignore` excludes `.env`, `.env.*`, `*.sqlite3`, `*.db`, `*.pem`, and `*.key`, preserving only `.env.example` and `backend/.env.example`.
- All external credentials (`SECRET_KEY`, `DATABASE_URL`, `GEMINI_API_KEY`, `DEEPSEEK_API_KEY`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_ACCOUNT_ID`) reside strictly on the server via environment variables.
- **Fail-closed production startup (`backend/core/settings.py`):** When `ENVIRONMENT=production`, Django raises `ValueError` on boot if:
  - `DEBUG=True`
  - `SECRET_KEY` is empty
  - `ALLOWED_HOSTS` is empty or `*`
  - `CORS_ALLOWED_ORIGINS` is empty or `*`
  - `DATABASE_URL` is absent
  - `STORAGE_PROVIDER=r2` lacks required R2 credentials or endpoint URL.
- When `ENVIRONMENT=production`, `SESSION_COOKIE_SECURE=True`, `CSRF_COOKIE_SECURE=True`, `SECURE_CONTENT_TYPE_NOSNIFF=True`, and `X_FRAME_OPTIONS='DENY'` are enforced automatically (with optional `SECURE_SSL_REDIRECT` and `SECURE_HSTS_SECONDS`).

---

## 2. Authentication & Session Lifecycle

- **Backend:** DRF global default permission is `rest_framework.permissions.IsAuthenticated` with `JWTAuthentication` (`djangorestframework_simplejwt`). Access tokens have a 1-day lifetime; refresh tokens have a 7-day lifetime (`SIMPLE_JWT`).
- **Frontend (`sessionManager.ts` + `apiClient.ts`):**
  - Access and refresh tokens are held **in memory and `sessionStorage`**—never `localStorage` (any legacy `localStorage` token keys are actively cleared on init, login, and logout).
  - Real-time inactivity timeout of **30 minutes** (`INACTIVITY_TIMEOUT_MS`) tracks user events and recalculates elapsed wall-clock time on `visibilitychange` and `focus` (so mobile screen-lock suspension cannot bypass session expiration).
  - HTTP `401` triggers a single shared `refreshAccessToken()` promise to avoid concurrent refresh storms.

---

## 3. Multi-Tenant Authorization & Isolation Model

Each agency is represented by a `Tenant` (`UUIDField`), and users (`CustomUser`) belong to a `tenant` with `role` (`admin` or `vistoriador`) plus Django's `is_superuser` flag.

### Isolation Rules & Real HTTP Behavior (`403` vs. `404` vs. `400`)

Authorization behavior differs intentionally across routes depending on whether isolation happens at the DRF queryset layer or via explicit object lookup:

1. **Role & Tenant Scoping:**
   - **Standard users (`vistoriador`) and tenant administrators (`role='admin'`, `is_superuser=False`):** Strictly scoped to their own `user.tenant`.
   - **Tenantless non-superusers (`user.tenant is None`, `is_superuser=False`):** Zero access to inspections, uploads, or AI endpoints.
   - **Global superusers (`is_superuser=True`):** Exclusive global cross-tenant access (when `user.tenant is None`, or via `_has_tenant_access()`).

2. **Queryset-Scoped `InspectionViewSet` Routes (`404 Not Found` on cross-tenant access):**
   - Applies to `GET /api/inspections/<id>/`, `PUT/PATCH /api/inspections/<id>/`, `DELETE /api/inspections/<id>/`, `GET /api/inspections/<id>/download_pdf/`, `POST /api/inspections/<id>/refresh-photo-urls/`, and `POST /api/inspections/<id>/create-exit/`.
   - `InspectionViewSet.get_queryset()` filters `qs.filter(tenant=user.tenant)` (or `qs.none()` for tenantless non-superusers). When DRF calls `self.get_object()`, foreign-tenant or `tenant=None` IDs are absent from the scoped queryset and return **`404 Not Found`** (not leaking whether the UUID exists in another tenant).
   - List endpoint `GET /api/inspections/` returns `200 OK` containing only the caller's tenant records (or an empty list for tenantless non-superusers).

3. **`POST /api/inspections/` Upsert & Nested UUID Guards (`403 Forbidden` / `400 Bad Request`):**
   - `InspectionSerializer.create()` supports client-UUID draft syncing. If `POST /api/inspections/` passes an `"id"` of an **existing `Inspection`** belonging to another tenant or `tenant=None` (non-superuser), `create()` looks up the existing record and raises `PermissionDenied` → **`403 Forbidden`** without altering data. (Likewise, `InspectionSerializer.update()` checks ownership and strips `tenant` to keep ownership immutable.)
   - Nested payload IDs (`Section`, `InspectionItem`, `Photo`, `GeneralCommentTopic`, `GeneralCommentPoint`, `FurnitureItem`, `Witness`) belonging to a different inspection (same or another tenant) or invalid/cross-inspection `storage_key` values raise `serializers.ValidationError` → **`400 Bad Request`** (and roll back the atomic update transaction).

4. **Explicit-Lookup Endpoints Using `_has_tenant_access()` (`404` when absent, `403` when unauthorized):**
   - `POST /api/ai/analyze-image/`: **`404`** if `inspection_id` or `photo_id` does not exist (or malformed UUID); **`403`** if existing resource belongs to another tenant / `tenant=None` (non-superuser), or if called without IDs by a tenantless non-superuser; **`400`** if `photo_id` belongs to a different `inspection_id`.
   - `POST /api/ai/analyze-delta/`: **`404`** if `inspection_id` does not exist; **`403`** if foreign tenant / `tenant=None` (non-superuser), or tenantless non-superuser without `inspection_id`.
   - `POST /api/ai/analyze-exit-photo/`: **`404`** if `exit_item_id` does not exist (or supplied `photo_id` is not under `exit_item`); **`403`** if `exit_item`'s inspection belongs to another tenant / `tenant=None` (non-superuser); **`400`** if inspection `type != 'saida'`.
   - `GET /api/ai/jobs/<uuid:job_id>/`: **`404`** if `job_id` does not exist; **`403`** if job's inspection belongs to another tenant (or `job.inspection` / `tenant` is `None` for non-superuser).
   - `POST /api/photos/upload-intent/`: **`400`** on `PhotoUploadIntentSerializer` validation errors (invalid UUID/MIME/`file_size`), **`404`** if `draft_inspection_id` does not exist (or if `photo_id` is new and the supplied `item_id` does not exist), and **`403`** for foreign-tenant inspections, `tenant=None` inspections (non-superuser), tenantless users, `inspection.status == 'concluida'`, existing `photo_id` belonging to another inspection/tenant, or existing `item_id` belonging to another inspection.

5. **Unauthenticated Access:**
   - All protected endpoints above enforce `IsAuthenticated` + `JWTAuthentication`, returning **`401 Unauthorized`** when no valid JWT is supplied.

---

## 4. Upload, Storage & Input Validation Controls

- **Anti-IDOR `storage_key` validation (`validate_storage_key` in `api/serializers.py`):**
  - `photo_upload_intent` generates keys strictly in the format `tenant/<tenant_id>/inspection/<inspection_id>/photo/<photo_id>.<ext>`, ignoring any client-supplied `tenant_id` and sanitizing `extension` against path traversal characters (`.`, `/`, `\`).
  - Both `InspectionSerializer.create()` and `InspectionSerializer.update()` reject mismatched `storage_key` prefixes, `..`, `://`, `?`, duplicate `storage_key` reuse across photos, or client-forged `storage_provider` values.
- **Image & Payload Validation (`api/validators.py` + `serializers.py` + `settings.py`):**
  - `DATA_UPLOAD_MAX_MEMORY_SIZE = 10 MB`.
  - `PhotoUploadIntentSerializer` restricts MIME types to `image/jpeg`, `image/png`, `image/webp`, `image/gif` and `file_size <= 10 MB`. (Note: the standard browser frontend rejects `image/gif` earlier inside `imageNormalization.ts`, whereas backend validation retains `image/gif` support.)
  - `validate_base64_image` (used by `/api/ai/analyze-image/`, `/api/ai/analyze-delta/`, and legacy Base64 `/api/ai/analyze-exit-photo/`) restricts Base64 payloads (`<= 12 MB` string, `<= 8 MB` decoded), verifies image integrity via Pillow (`img.verify()`), restricts dimensions to `4096x4096`, and blocks high-pixel-density decompression bombs.
  - Frontend `normalizeImageForUpload` strips EXIF metadata (including potential GPS coordinates) before R2 upload.
- **Private Bucket + Signed URLs:**
  - Buckets remain private; `storage_adapter` issues short-lived presigned `PUT` and `GET` URLs (`900` seconds default via `AWS_QUERYSTRING_EXPIRE`).
- **Rate Limiting (`api/throttles.py`):**
  - AI endpoints apply `BurstRateThrottle` (`20/min`) and `SustainedRateThrottle` (`300/hour`) per authenticated user, returning `429` with `Retry-After`.
  - `ai_analyze_exit_photo` additionally caps concurrent `processing`/`queued` `AIProcessingJob`s at `5` per tenant (`429`).
- **Safe Error Responses:**
  - `ai_analyze_image`, `ai_analyze_delta`, `ai_analyze_exit_photo`, `ai_jobs_status`, `photo_upload_intent`, and `download_pdf` log errors server-side and return generic error messages to clients without leaking stack traces, file paths, or SDK exceptions.

---

## 5. Implemented Controls vs. Pending Recommendations

> **Audit Scope Notice:** **No independent third-party security audit, formal SAST/DAST scanning pipeline, or penetration test (pentest) has been conducted on this system.** Security claims in this repository reflect code inspection and automated unit/integration tests executed offline in Django/Vitest.

### 5.1 Implemented Controls (Present in Codebase)
- Fail-closed production configuration validation in `backend/core/settings.py` (`SECRET_KEY`, `DEBUG=False`, `ALLOWED_HOSTS`, `CORS_ALLOWED_ORIGINS`, `DATABASE_URL`, `R2_*`).
- Strict tenant isolation via `_has_tenant_access()`, queryset filtering, immutable `tenant` on updates, and nested UUID/IDOR checks.
- Client-side `sessionStorage`/in-memory JWT storage (actively clearing `localStorage`) with a 30-minute wall-clock inactivity timeout (`sessionManager.ts`).
- Anti-IDOR `storage_key` validation, Pillow decompression-bomb guards (`validate_base64_image`), EXIF stripping on upload normalization, DRF throttling, and sanitized HTTP `500` responses.

### 5.2 Pending Security Hardening & Known Gaps (Not Yet Implemented)

| Area | Current State / Limitation | Pending Production Recommendation |
|---|---|---|
| **XSS & CSP defense-in-depth** | JWTs reside in `sessionStorage` + JS memory (mitigates cross-session persistence vs. `localStorage`, but remains readable by JS if an XSS vector were ever introduced); no `Content-Security-Policy` header is configured in Django/frontend. | Add strict `Content-Security-Policy` headers at the reverse proxy/CDN, preserve React auto-escaping, avoid `dangerouslySetInnerHTML`, or migrate to `HttpOnly; Secure; SameSite` cookies if deployed behind a same-origin SSR/proxy gateway. |
| **Token revocation & TTL** | `SIMPLE_JWT` uses a `1 day` access TTL and `7 day` refresh TTL without `rest_framework_simplejwt.token_blacklist` or `ROTATE_REFRESH_TOKENS`. Logout clears client state only. | Enable `token_blacklist` + refresh rotation and shorten access token lifetime (e.g., `15–30 min`) before public production launch. |
| **Shared rate-limit cache** | DRF throttling uses Django's default in-memory `LocMemCache` unless configured otherwise, so throttle counters are per-process. | Configure a shared Redis cache backend (`django.core.cache.backends.redis.RedisCache`) in multi-worker production so rate limits apply globally. |
| **Presigned `PUT` size enforcement** | `generate_presigned_put()` signs `ContentType` (`AWS_QUERYSTRING_EXPIRE=900s`) without signing `ContentLength` / `content-length-range` conditions; the `10 MB` check in `photo_upload_intent` trusts declared `file_size`. | Enforce signed `ContentLength` or bucket-level object-size limits / post-upload `verify_cloud_object` size checks before accepting oversized objects. |
| **Test-mode storage check bypass** | `InspectionViewSet._verify_storage_keys` returns early when `'test' in sys.argv`. | Validate live R2 `HEAD` verification and strict bucket CORS policy (`PUT` from exact frontend origin only, zero public read/list) in a staging environment. |
| **CORS / Dev HTTPS** | Local dev uses `@vitejs/plugin-basic-ssl` and permits `ALLOWED_HOSTS=['*']` / `CORS_ALLOW_ALL_ORIGINS=True` when `ENVIRONMENT=development` and env lists are omitted. | Always deploy behind TLS termination (HTTPS) with `ENVIRONMENT=production`, explicit `ALLOWED_HOSTS`, `CORS_ALLOWED_ORIGINS`, `CSRF_TRUSTED_ORIGINS`, `SECURE_SSL_REDIRECT=True`, and `SECURE_HSTS_SECONDS`. |
