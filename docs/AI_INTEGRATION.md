# AI Integration & Guardrails

This document describes how **Google Gemini** and **DeepSeek** are integrated into Vistoria Pro, including provider routing, fallback behavior, prompt engineering, deterministic guardrails, job concurrency, and usage/cost auditing.

---

## 1. Providers & Routing Architecture (`backend/api/ai_service.py`)

Vistoria Pro uses two distinct AI pipelines depending on the inspection task:

| Pipeline | Primary Provider | Fallback Chain | SDK / Transport |
|---|---|---|---|
| **Individual Photo Analysis** (`analyze_image`) | `gemini-3.8-flash` | `gemini-3.6-flash` → `gemini-3.5-flash-lite` → `gemini-3-flash-preview` | Official `google-genai` SDK (`genai.Client`) with JSON `response_schema` (`RESPONSE_SCHEMA`) |
| **Delta Comparison — Entry vs. Exit** (`analyze_image_delta`) | `deepseek-flash` | Sequential fallback to `MODELS` list on Gemini (`gemini-3.8-flash` → ... → `gemini-3-flash-preview`) | `openai.OpenAI(base_url="https://api.deepseek.com")` (`timeout=20.0`, `response_format={"type": "json_object"}`) for primary; `google-genai` for Gemini fallback |

### Key Routing Details
- **Server-side isolation:** Both `GEMINI_API_KEY` and `DEEPSEEK_API_KEY` are read exclusively on the backend (`os.environ`). No AI SDK or key is used in the frontend bundle.
- **Independent key resolution in Delta:** `analyze_image_delta` attempts DeepSeek whenever `DEEPSEEK_API_KEY` is configured—even if `GEMINI_API_KEY` is absent. `GEMINI_API_KEY` is only required when entering the Gemini fallback loop (or upfront if neither key is set).
- **Automatic human-review flag on fallback:** Whenever `attempt_count > 1` (either a secondary Gemini model or Gemini fallback after DeepSeek), `analyze_image` / `analyze_image_delta` set `requires_human_review = True`.

---

## 2. Prompt Engineering & Structured Schemas

Prompts are versioned constants stored in `backend/api/ai_service.py`. `AIAnalysisLog` records `prompt_version="v2.0"` and `schema_version="v1.0"`, while `AIProcessingJob` in `api/views.py` constructs idempotency keys using `prompt_version="v2"` and `schema_version="v1"`:

### 2.1 Individual Inspection (`VISUAL_INSPECTION_PROMPT_V2` + `RESPONSE_SCHEMA`)
- **Core visual principle:** Explicitly instructs the model *not* to assume every photo contains a defect; natural material texture, shadows, reflections, uneven lighting, and manufacturing marks must not be reported as anomalies.
- **Evidence gate:** `"N/A"` is reserved strictly for occluded, dark, blurry, or missing-subject images—never used just because no defect was found.
- **Privacy constraints:** Prohibits transcribing names, faces, documents, personal photos, screens, license plates, or evaluating occupant lifestyle/cleanliness.
- **Structured output fields:** `item_detectado` (≤ 4 words), `material_aparente` (≤ 3 words), `anomalia_identificada` (≤ 15 words), `status_sugerido` (`Bom`, `Regular`, `Ruim`, `Não Conforme`, `N/A`), `legenda_curta` (≤ 8 words), `gravidade` (`baixa`, `media`, `alta`).

### 2.2 Delta Analysis (`DELTA_SYSTEM_PROMPT_V2` + `DELTA_RESPONSE_SCHEMA`)
- **Inputs injected into prompt:** Entry and exit images plus contextual metadata (`item_detectado_entrada`, `material_aparente_entrada`, `status_entrada_confirmado`, `anomalia_identificada_entrada`, `tempo_locacao_meses`).
- **Photographic vs. physical differences:** Instructs the model to classify differences explainable by lighting, shadow, reflection, angle, compression, or focus as `indeterminado`, rather than inventing new damage (`novo`) or worsening (`agravamento`).
- **Quality gate (`comparacao_possivel`):** When angle/occlusion/resolution prevents comparison, enforces `classificacao_comparativa="indeterminado"` and `desgaste_natural="indeterminado"`.
- **Structured output fields:** `comparacao_possivel` (`bool`), `classificacao_comparativa` (`sem_alteracao_relevante`, `preexistente_sem_alteracao`, `novo`, `agravamento`, `indeterminado`), `desgaste_natural` (`sim`, `nao`, `indeterminado`), `descricao_comparativa` (≤ 12 words), `observacao_para_revisao_humana`.

---

## 3. Deterministic Post-Processing Guardrails

Before returning results or persisting suggestions, `ai_service.py` runs deterministic checks:

1. **Prohibited Language Filter (`_detect_prohibited_language`):**
   - Regex blocklist (`PROHIBITED_TERMS`) catches legal/liability/structural claims such as `responsabilidade`, `culpa`, `locatário`, `inquilino`, `proprietário`, `cobrança`, `indenização`, `multa`, `mau uso`, `dano estrutural`.
   - If detected in individual analysis: sets `prohibited_language_detected=True`, `requires_human_review=True`, forces `status_sugerido="N/A"`, and `gravidade="baixa"`.
   - If detected in Delta analysis: sets `prohibited_language_detected=True`, `requires_human_review=True`, and forces `classificacao_comparativa="indeterminado"` and `desgaste_natural="indeterminado"`.
2. **Status / Severity Coherence (`_validate_and_normalize_simple`):**
   - Invalid enum values coerce to `"N/A"` + `requires_human_review=True`.
   - `"Bom"` + `"alta"` coerces gravity to `"baixa"` + `requires_human_review=True`.
   - `"Não Conforme"` + `"baixa"` coerces gravity to `"alta"` + `requires_human_review=True`.
   - `"N/A"` sets `visual_evidence_insufficient=True` and normalizes descriptive placeholders.
3. **Context Mismatch Detection:**
   - Compares `item_contexto` against `item_detectado` via normalized word overlap (excluding Portuguese stopwords); zero overlap triggers `item_context_mismatch=True` and `requires_human_review=True`.
4. **Delta Rules (`_validate_and_normalize_delta`):**
   - `comparacao_possivel=False` overrides classification/wear to `indeterminado` and sets `requires_human_review=True`.
   - `desgaste_natural` is only allowed when `classificacao_comparativa` is `"novo"` or `"agravamento"`; otherwise it is forced to `"indeterminado"`.
5. **Human-in-the-Loop Guarantee:**
   - AI outputs populate `ai_suggested_status`, `ai_suggested_description`, `ai_evidence_insufficient`, and `DeltaAnalysis`. **`InspectionItem.status` and `InspectionItem.description` are never automatically overwritten by AI.**

---

## 4. Exit Photo Pairing & Background Job Runner

```mermaid
flowchart TD
    Req["POST /api/ai/analyze-exit-photo/"] --> Validate["Validate tenant, exit_item, view_key, image/photo_id"]
    Validate --> Pair["Check entry_item.photos.filter(view_key=view_key)"]
    Pair -->|"0 matches"| NoMatch["pairing_status = no_match<br/>Dispatch Individual Job only"]
    Pair -->|"1 match"| Paired["pairing_status = paired<br/>Dispatch Individual + Delta Jobs"]
    Pair -->|">= 2 matches"| Ambiguous["pairing_status = ambiguous<br/>Dispatch Individual Job only + ambiguity_warning"]
    NoMatch --> Poll["202 Accepted -> Client polls GET /api/ai/jobs/<id>/"]
    Paired --> Poll
    Ambiguous --> Poll
```

### Idempotency & Zombie Recovery (`backend/api/services/ai_job_runner.py`)
- **Idempotency key:** `UniqueConstraint(fields=['job_type', 'idempotency_key', 'generation'], name='unique_ai_processing_job')`:
  - Individual: `<photo.id>:<prompt_version>:<schema_version>`
  - Delta: `<entry_photo.id>:<exit_photo.id>:<prompt_version>:<schema_version>`
- **Retries & Manual Reanalysis:** `failed` jobs reuse the same `generation` and increment `attempt_count`; `reanalyze=True` increments `generation`.
- **Zombie TTL (`ZOMBIE_TTL_SECONDS = 180`):** If a `processing` job exceeds 180s without updates (e.g., process restart), a subsequent request atomically takes over the job.
- **Thread & DB Connection Lifecycle:** `_process_ai_job` runs in a `threading.Thread(daemon=True)` and calls `close_old_connections()` at entry and in `finally:` when outside `connection.in_atomic_block`. `get_or_create_job` includes a bounded retry on SQLite `OperationalError` table-lock contention.
- **Race Protection on Reanalysis:** `ai_analyze_image` checks `AIAnalysisLog.objects.filter(photo=photo_obj, created_at__gt=started_at).exists()` before persisting so delayed responses do not overwrite newer analyses; failures on re-analysis preserve prior `'analisada'` status.

---

## 5. Audit Logging & Usage Ledger

Every provider attempt is recorded across two complementary models:
- **`AIAnalysisLog`**: Functional/audit record storing `correlation_id`, `analysis_type`, `model_used`, `model_version`, `prompt_version`, `schema_version`, `raw_response`, token counts (`input`, `output`, `cached`, `thoughts`, `total`), `status`, and `error_message`.
- **`AIUsageLedger`**: Billing/telemetry ledger storing unique `attempt_id`, shared `correlation_id`, `provider`, `error_category` (`timeout`, `auth`, `network`, `api_http`, `parsing`, `validation`, `config`, `api_runtime`), `cost_state` (`measured` / `unknown`), and `billing_event_type` (`chargeable`, `non_chargeable_fallback`, `internal_error`). Ledger persistence failures are logged and isolated so they never break the user-facing analysis response.

> **Cost Note:** Unit token prices currently configured in `ai_service.py` (`0.00015`/`0.00060` for DeepSeek and `0.0001`/`0.0002` per 1k tokens for Gemini) are **estimated local reference values** for ledger telemetry—not live billing rates from provider invoices.

---

## 6. Known Limitations of Automated AI Analysis

1. **Static visual evidence only:** Photographs cannot verify mechanical/electrical function, hidden leaks, or structural integrity.
2. **No live network verification in CI:** Automated tests verify prompts, schemas, guardrails, routing, fallback, and ledger accounting via mocks (`unittest.mock`); live provider accuracy and latency depend on external APIs and image quality.
3. **In-memory daemon threads:** Background jobs do not survive process restarts without client retry/zombie takeover; a production scale-out would migrate `ai_job_runner.py` to a persistent brokered worker (see [docs/DECISIONS.md](DECISIONS.md)).
