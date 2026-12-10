# Image Upload, Offline-First Persistence & Cloudflare R2 Storage

This document explains how Vistoria Pro captures, normalizes, persists offline, uploads, reads, and cleans up inspection photographs.

---

## 1. Design Goals

Early prototypes stored Base64 image strings directly inside JSON payloads and database text columns (`Photo.url`), which caused large API payloads, high memory consumption on mobile browsers (especially Safari/iOS), and database bloat. The current architecture decouples binary storage from Django API payloads using:
1. **Deterministic client-side normalization** before upload.
2. **IndexedDB offline-first buffering** for field resilience.
3. **Direct browser-to-Cloudflare R2 uploads** via short-lived presigned URLs (`PUT` and `GET`).
4. **Backward compatibility** for legacy Base64 photos via `storage_adapter.get_photo_bytes()`.

---

## 2. Client-Side Image Pipeline & End-to-End Limits

### 2.1 Deterministic Normalization (`frontend/src/utils/imageNormalization.ts`)
When a user captures or selects a file (`createLocalPhoto` in `photoStorageService.ts`), `normalizeImageForUpload` (`IMAGE_PROCESSING_VERSION = "v1"`) executes:
1. **Format & Input Size Guard:** Rejects `image/gif` (when `file.type === 'image/gif'`) and input files larger than **`40 MB`** (`MAX_FILE_SIZE_BYTES = 40 * 1024 * 1024`).
2. **Pixel Density Guard:** Rejects images above **`40 MP`** (`MAX_IMAGE_MEGAPIXELS = 40,000,000`).
3. **Manual EXIF Orientation Parsing:** Reads the JPEG `0xFFE1` APP1 EXIF header (`0x0112` orientation tag, values `1..8`) using a `DataView` on the first `64 KB` of the file to ensure deterministic rotation across mobile browsers.
4. **Canvas Re-encoding:** Scales longest dimension to at most `2560px`, fills a white RGB background (`#FFFFFF`), applies the EXIF transform matrix, strips EXIF metadata, and exports as **`image/jpeg`** at quality **`0.84`**.
5. **Content Hashing:** Computes `SHA-256` (`crypto.subtle.digest`) over the canonical JPEG blob (`content_hash`), enabling backend deduplication on exit-photo re-submissions.

### 2.2 End-to-End Size Boundaries: Frontend (`40 MB`) vs. Backend (`10 MB`)
The codebase enforces **distinct size limits at different stages** of the pipeline rather than one uniform byte threshold:

| Stage | Component | Limit | Rationale & Real Behavior |
|---|---|---|---|
| **Raw camera / gallery selection (pre-normalization)** | `imageNormalization.ts` (`normalizeImageForUpload`) | **`40 MB` / `40 MP`** | High-resolution smartphone photos (e.g., 15–35 MB) must be accepted locally before client compression downscales them (`<= 2560px`, JPEG `0.84`, usually producing sub-2 MB files). |
| **Direct cloud upload intent** | `PhotoUploadIntentSerializer` (`POST /api/photos/upload-intent/`) | **`1 byte` to `10 MB`** | Validates the normalized `file_size` metadata before signing a presigned `PUT` URL. Note: `photoStorageService.ts` does **not** run a separate `<= 10 MB` pre-check on the normalized blob before requesting the intent, and `generate_presigned_put()` signs `ContentType` without signing an S3 `Content-Length` condition on the `PUT` URL itself. |
| **Django JSON/request body ceiling** | `core/settings.py` (`DATA_UPLOAD_MAX_MEMORY_SIZE`) | **`10 MB`** | Bounds total JSON/metadata request size hitting Django WSGI/ASGI workers. |
| **Legacy / sync Base64 AI endpoints** | `aiVisionService.ts` & `api/validators.py` | **`4 MB` string** (client) / **`12 MB` Base64 (`8 MB` decoded, `4096x4096` px)** (backend) | `validateImagePayload` in `aiVisionService.ts` caps each Base64 image at `4 * 1024 * 1024` chars (~3 MB binary) so paired Delta JSON requests fit safely inside Django's `10 MB` request ceiling; `validate_base64_image` enforces `8 MB` decoded / `4096x4096` decompression-bomb bounds on the server. |

### 2.3 Image Format Divergence (GIF Rejected in Frontend vs. Accepted in Backend API)
- **HTML UI pickers (`SectionsManager.tsx`, `ExitInspectionPage.tsx`):** File `<input>` elements declare `accept="image/*"`, passing any chosen file to `createLocalPhoto` → `normalizeImageForUpload`.
- **Standard Frontend Capture/Upload Flow (GIF Rejected):** `normalizeImageForUpload` (`imageNormalization.ts`) explicitly rejects `image/gif` immediately, allowing only `image/jpeg`, `image/png`, and `image/webp` to proceed to canonical JPEG export. Likewise, `getPhotoExtension` (`photoStorageService.ts`) only recognizes `jpeg`/`jpg`, `png`, and `webp` (defaulting other inputs to `'jpeg'`), and `services/imageOptimizer.ts` restricts Base64 AI inputs to `['image/jpeg', 'image/png', 'image/webp']`. *(Edge note: because the check inspects `file.type === 'image/gif'`, a file lacking MIME metadata in `File.type` would attempt canvas decoding rather than hitting the early string guard.)*
- **Backend API Endpoints (GIF Accepted at Serializer/Validator Level):** In contrast, `PhotoUploadIntentSerializer` (`POST /api/photos/upload-intent/`) accepts `['image/jpeg', 'image/png', 'image/webp', 'image/gif']`, and both `validate_base64_image` (`api/validators.py`) and `_detect_mime_from_bytes` (`api/ai_service.py`) accept `JPEG`, `PNG`, `WEBP`, and `GIF`. Thus, the standard browser UI blocks GIF files upfront during normalization, while direct API callers or legacy payloads with GIF remain permitted by backend validation.

### 2.4 Offline-First Persistence (`frontend/src/hooks/useInspectionReport.ts`)
- Drafts are stored in IndexedDB via `idb-keyval` under `vistoria_draft_<id>` (and active pointer `vistoria_active_id`).
- Local previews use `URL.createObjectURL(normalizedFile)` (`blob:` URLs) rather than storing giant Base64 strings in React state.
- On app reload (`reviveReport`), `localFile` blobs stored in IndexedDB regenerate valid `blob:` preview URLs, and any interrupted `UPLOADING` state is reset to `PENDING` for automatic retry when online.

---

## 3. Direct Upload Flow to Cloudflare R2

```mermaid
sequenceDiagram
    participant UI as React Client
    participant IDB as IndexedDB
    participant API as Django API
    participant R2 as Cloudflare R2 (S3)

    UI->>UI: normalizeImageForUpload (<=40MB in -> <=2560px JPEG, SHA-256)
    UI->>IDB: Persist photo (status: PENDING, localFile)
    UI->>API: POST /api/inspections/ or PUT (ensureDraftInspection)
    API-->>UI: 200/201 Draft inspection registered
    UI->>API: POST /api/photos/upload-intent/ (draft_id, photo_id, mime, size, hash)
    API->>API: Validate tenant, status != concluida, MIME, size <= 10MB
    API->>API: Build storage_key = tenant/<tid>/inspection/<iid>/photo/<pid>.<ext>
    API->>API: Create/reuse Photo row & sign PUT URL (AWS_QUERYSTRING_EXPIRE=900s)
    API-->>UI: { upload_url, storage_key, expires_at, photo_id, draft_inspection_id }
    UI->>R2: PUT <upload_url> (binary JPEG + Content-Type)
    R2-->>UI: 200 OK / 204 No Content
    UI->>IDB: Update photo (upload_status: COMPLETED, storage_key)
    Note over UI,API: Final inspection save:
    UI->>API: POST /api/inspections/ or PUT /api/inspections/<id>/ (photo metadata + storage_key)
    API->>API: validate_storage_key() anti-IDOR check
    API->>R2: HEAD object (_verify_storage_keys -> verify_cloud_object)
    R2-->>API: 200 OK (ContentLength, ContentType)
    API-->>UI: 200/201 OK (inspection + fresh presigned GET URLs)
```

### Key Safeguards in the Upload Flow
- **In-flight deduplication:** `activeUploads` (`Map<string, Promise<InspectionPhoto>>` in `photoStorageService.ts`) and `ensureDraftPromises` (`inspectionService.ts`) prevent duplicate `upload-intent` or draft-creation calls on double-clicks or concurrent component renders.
- **Draft-before-intent ordering:** `uploadPhotoWorkflow` skips requesting an upload intent if `draft_inspection_id` is absent, avoiding `404` failures before draft registration.
- **Export blocking:** `Header.tsx` (`executeExport`) and `inspectionService.ts` (`validatePhotosBeforeSave`) block cloud save/PDF export if any photo is `PENDING`, `UPLOADING`, `FAILED`, or missing a `storage_key`.
- **Short-lived read URLs:** `PhotoSerializer.to_representation` never persists presigned `GET` URLs in the database; it signs fresh URLs on read (`AWS_QUERYSTRING_EXPIRE`, default `900` seconds in `settings.py`) and `POST /api/inspections/<id>/refresh-photo-urls/` lets the frontend refresh expired URLs without reloading the whole form.
- **Test-mode `HEAD` bypass note:** `InspectionViewSet._verify_storage_keys` intentionally skips `verify_cloud_object` when `'test' in sys.argv` so offline Django test suites do not hit R2; live R2 `HEAD` verification must be confirmed in staging/production.

---

## 4. Storage Adapter & Legacy Compatibility (`backend/api/storage_adapter.py`)

- `get_photo_bytes(photo)`:
  - If `photo.storage_key` is set, fetches bytes into memory via `boto3` `get_object` (with 1 controlled retry after `0.3s`). It deliberately **does not** fall back to `photo.url` if cloud retrieval fails, preventing stale/corrupted fallback reads.
  - Only if `storage_key` is empty and `photo.url` is populated does it decode legacy Base64 data URLs.
- No temporary files are written to disk during cloud reads (`BytesIO` / RAM buffers only).

---

## 5. Deletion & Orphan Garbage Collection

1. **Deferred Purge Queue (`api/signals.py` + `PendingStoragePurge`):**
   - Deleting a `Photo` (directly or via `Inspection`/`Section` cascade) triggers `pre_delete` to enqueue its `storage_key` in `PendingStoragePurge`.
   - Keeping object deletion asynchronous ensures database transaction rollbacks never orphan or prematurely delete live cloud objects.
2. **Batch Cleanup Command (`python manage.py storage_cleanup`):**
   - Supports `--dry-run`, `--limit`, `--max-orphans`, `--age-hours` (default `24h`), and `--max-retries` (default `3`).
   - **Step 1 (Purge Queue):** Re-checks if a queued `storage_key` was re-referenced by an active `Photo` before calling `delete_cloud_object()`. Retries failures up to `max-retries`.
   - **Step 2 (Orphan GC):** Lists bucket objects via `list_objects_v2` paginator; objects older than `age-hours` not present in `Photo` or `PendingStoragePurge` are removed as abandoned uploads.
