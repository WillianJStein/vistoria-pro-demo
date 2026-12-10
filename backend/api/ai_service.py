"""
Serviço de IA para análise de imagens de vistoria.
Usa o SDK oficial do Google Generative AI (Gemini) com Structured Outputs.
A chave da API fica segura no servidor, nunca é exposta ao frontend.
"""
import json
import os
import logging
import uuid
import re
from google import genai
from google.genai import types

logger = logging.getLogger(__name__)

PROHIBITED_TERMS = [
    r"\bresponsabilidade\b", r"\bresponsável\b",
    r"\bculpa\b", r"\bcausado por\b",
    r"\blocatário\b", r"\binquilino\b", r"\bproprietário\b", r"\blocador\b",
    r"\bcobrança\b", r"\bcobrado\b", r"\bindenização\b", r"\bmulta\b",
    r"\bobrigação\b", r"\bobrigação de reparar\b",
    r"\bmau uso\b", r"\bmal uso\b",
    r"\bestrutural\b", r"\bdano estrutural\b", r"\bproblema estrutural\b"
]

def _detect_prohibited_language(text: str) -> bool:
    if not text:
        return False
    text_lower = text.lower()
    for term in PROHIBITED_TERMS:
        if re.search(term, text_lower):
            return True
    return False

def _validate_and_normalize_simple(raw_dict: dict) -> dict:
    normalized = dict(raw_dict)
    normalized["requires_human_review"] = False
    normalized["prohibited_language_detected"] = False
    normalized["item_context_mismatch"] = False
    
    # Evidência visual insuficiente representa SOMENTE a incapacidade da IA de avaliar a imagem
    # (ex: foto escura, desfocada, obstruída, onde a própria IA retornou N/A)
    raw_status = raw_dict.get("status_sugerido")
    normalized["visual_evidence_insufficient"] = (raw_status == "N/A")
    
    # 1. Prohibited language
    texts_to_check = [
        str(normalized.get("anomalia_identificada", "")),
        str(normalized.get("legenda_curta", ""))
    ]
    if any(_detect_prohibited_language(t) for t in texts_to_check):
        normalized["requires_human_review"] = True
        normalized["prohibited_language_detected"] = True
        normalized["status_sugerido"] = "N/A" # Invalidar uso automático
        normalized["gravidade"] = "baixa"

    # 2. Enum check
    valid_status = ["Bom", "Regular", "Ruim", "Não Conforme", "N/A"]
    if normalized.get("status_sugerido") not in valid_status:
        normalized["status_sugerido"] = "N/A"
        normalized["requires_human_review"] = True

    # 3. Combinação inválida status/gravidade
    st = normalized.get("status_sugerido")
    gr = normalized.get("gravidade")
    if st == "Bom" and gr == "alta":
        normalized["gravidade"] = "baixa"
        normalized["requires_human_review"] = True
    elif st == "Não Conforme" and gr == "baixa":
        normalized["gravidade"] = "alta"
        normalized["requires_human_review"] = True
    elif raw_status == "N/A":
        normalized["item_detectado"] = "Não identificável"
        normalized["material_aparente"] = "Não identificável"
        normalized["anomalia_identificada"] = "Imagem inconclusiva"
        normalized["legenda_curta"] = "Imagem inconclusiva"
        normalized["gravidade"] = "baixa"

    # 4. Incompatibilidade de item_contexto vs item_detectado
    item_contexto = raw_dict.get("_item_contexto_injetado") 
    item_detectado = normalized.get("item_detectado", "")
    if item_contexto and item_detectado and item_detectado != "Não identificável":
        ctx_lower = str(item_contexto).lower().strip()
        det_lower = str(item_detectado).lower().strip()
        
        # Word overlap para evitar falsos positivos
        stopwords = {"de", "da", "do", "com", "para", "em", "no", "na", "um", "uma"}
        ctx_words = {w for w in ctx_lower.split() if w not in stopwords and len(w) >= 2}
        det_words = {w for w in det_lower.split() if w not in stopwords and len(w) >= 2}
        
        # Só marca como mismatch se não houver NENHUMA palavra em comum entre contexto e detectado
        # (E se ambos tiverem palavras válidas extraídas)
        if ctx_words and det_words and not ctx_words.intersection(det_words):
            normalized["requires_human_review"] = True
            normalized["item_context_mismatch"] = True

    # Remove o campo temporário injetado
    if "_item_contexto_injetado" in normalized:
        del normalized["_item_contexto_injetado"]

    return normalized

def _validate_and_normalize_delta(raw_dict: dict) -> dict:
    normalized = dict(raw_dict)
    normalized["requires_human_review"] = False
    normalized["prohibited_language_detected"] = False
    
    # 1. Prohibited language
    texts_to_check = [
        str(normalized.get("descricao_comparativa", "")),
        str(normalized.get("observacao_para_revisao_humana", ""))
    ]
    if any(_detect_prohibited_language(t) for t in texts_to_check):
        normalized["requires_human_review"] = True
        normalized["prohibited_language_detected"] = True
        normalized["classificacao_comparativa"] = "indeterminado"
        normalized["desgaste_natural"] = "indeterminado"

    # 2. Delta comparacao_possivel rules
    if not normalized.get("comparacao_possivel", True):
        normalized["classificacao_comparativa"] = "indeterminado"
        normalized["desgaste_natural"] = "indeterminado"
        normalized["descricao_comparativa"] = "Comparação não realizada — imagem inconclusiva"
        if not normalized.get("observacao_para_revisao_humana"):
            normalized["observacao_para_revisao_humana"] = "Comparação não realizada — verificar enquadramento ou fotos de referência"
        normalized["requires_human_review"] = True

    # 3. Desgaste natural só se for novo ou agravamento
    if normalized.get("classificacao_comparativa") not in ["novo", "agravamento"]:
        normalized["desgaste_natural"] = "indeterminado"

    return normalized

def _log_ai_call(
    correlation_id, analysis_type, model_used, status_str, error_msg, 
    raw_json, response, prompt_version="v1.0", schema_version="v1.0",
    inspection=None, item=None, photo=None, delta_analysis=None, **kwargs
):
    """Auxiliar para registrar a chamada de IA no AIAnalysisLog e AIUsageLedger."""
    from api.models import AIAnalysisLog, AIUsageLedger
    from django.utils import timezone
    import uuid
    
    # 1. Normalizar Usage
    usage = {
        "input_tokens": 0, "output_tokens": 0, "total_tokens": 0, 
        "reasoning_tokens": 0, "cached_tokens": 0, "tool_tokens": 0, 
        "provider_request_id": None, "model_version": None
    }
    provider = 'deepseek' if 'deepseek' in model_used.lower() else 'gemini'
    
    if response:
        usage["model_version"] = getattr(response, 'model_version', None)
        if provider == 'gemini':
            meta = getattr(response, 'usage_metadata', None)
            if isinstance(meta, dict):
                usage["input_tokens"] = meta.get('prompt_token_count', 0) or 0
                usage["output_tokens"] = meta.get('candidates_token_count', 0) or 0
                usage["total_tokens"] = meta.get('total_token_count', 0) or 0
                usage["cached_tokens"] = meta.get('cached_content_token_count', 0) or 0
                usage["reasoning_tokens"] = meta.get('thoughts_token_count', 0) or 0
                usage["tool_tokens"] = meta.get('tool_use_prompt_token_count', 0) or 0
            elif meta:
                usage["input_tokens"] = getattr(meta, 'prompt_token_count', 0) or 0
                usage["output_tokens"] = getattr(meta, 'candidates_token_count', 0) or 0
                usage["total_tokens"] = getattr(meta, 'total_token_count', 0) or 0
                usage["cached_tokens"] = getattr(meta, 'cached_content_token_count', 0) or 0
                usage["reasoning_tokens"] = getattr(meta, 'thoughts_token_count', 0) or 0
                usage["tool_tokens"] = getattr(meta, 'tool_use_prompt_token_count', 0) or 0
            usage["provider_request_id"] = getattr(response, 'response_id', None)
            
        elif provider == 'deepseek':
            ds_usage = getattr(response, 'usage', None)
            if ds_usage:
                usage["input_tokens"] = getattr(ds_usage, 'prompt_tokens', 0) or 0
                usage["output_tokens"] = getattr(ds_usage, 'completion_tokens', 0) or 0
                usage["total_tokens"] = getattr(ds_usage, 'total_tokens', 0) or 0
            usage["provider_request_id"] = getattr(response, 'id', None)
            
    # Evita que MagicMocks de testes vazem para o ORM do Django
    for k in ["input_tokens", "output_tokens", "total_tokens", "cached_tokens", "reasoning_tokens", "tool_tokens"]:
        val = usage.get(k)
        if hasattr(val, 'resolve_expression'):
            usage[k] = 0
    if hasattr(usage.get("provider_request_id"), 'resolve_expression'):
        usage["provider_request_id"] = "mock-req-id"
    if hasattr(usage.get("model_version"), 'resolve_expression'):
        usage["model_version"] = "mock-model"

    # Criar AIAnalysisLog (Funcional)
    analysis_log = None
    model_version = usage["model_version"]
    response_id = usage["provider_request_id"]

    try:
        analysis_log = AIAnalysisLog.objects.create(
            correlation_id=str(correlation_id),
            inspection=inspection,
            item=item,
            photo=photo,
            delta_analysis=delta_analysis,
            analysis_type=analysis_type,
            model_used=model_used,
            model_version=model_version,
            response_id=response_id,
            prompt_version=prompt_version,
            schema_version=schema_version,
            raw_response=raw_json,
            input_tokens=usage["input_tokens"],
            output_tokens=usage["output_tokens"],
            total_tokens=usage["total_tokens"],
            cached_content_tokens=usage["cached_tokens"],
            thoughts_tokens=usage["reasoning_tokens"],
            tool_use_prompt_tokens=usage["tool_tokens"],
            status=status_str,
            error_message=error_msg,
        )
    except Exception as e:
        logger.error(f"[IA Log Error] Falha ao salvar AIAnalysisLog: {e}")
        
    # Criar AIUsageLedger se for uma tentativa de API válida
    is_api_attempt = kwargs.get('is_api_attempt', True)
    if is_api_attempt:
        try:
            error_category = kwargs.get('error_category', None)
            billing_event_type = kwargs.get('billing_event_type', 'chargeable')
            cost_state = 'measured' if response else 'unknown'
            
            # Não inferir tokens se não tem response
            if not response:
                usage["input_tokens"] = None
                usage["output_tokens"] = None
                usage["total_tokens"] = None
                usage["reasoning_tokens"] = None
            
            # Tabela de referência estimada para registro local (USD por 1k tokens)
            unit_price_in = 0.00015 if provider == 'deepseek' else 0.0001
            unit_price_out = 0.00060 if provider == 'deepseek' else 0.0002
            
            input_cost = (usage["input_tokens"] or 0) * unit_price_in / 1000.0
            output_cost = (usage["output_tokens"] or 0) * unit_price_out / 1000.0
            total_cost = input_cost + output_cost
            
            AIUsageLedger.objects.create(
                attempt_id=uuid.uuid4(),
                correlation_id=str(correlation_id),
                analysis_log=analysis_log,
                tenant=inspection.tenant if inspection else None,
                inspection=inspection,
                provider=provider,
                model_used=model_used,
                analysis_type=analysis_type,
                provider_request_id=usage["provider_request_id"],
                status=status_str,
                error_category=error_category,
                input_tokens=usage["input_tokens"],
                output_tokens=usage["output_tokens"],
                reasoning_tokens=usage["reasoning_tokens"],
                total_tokens=usage["total_tokens"],
                pricing_timestamp=timezone.now(),
                unit_price_input=unit_price_in,
                unit_price_output=unit_price_out,
                input_cost_usd=input_cost,
                output_cost_usd=output_cost,
                total_cost_usd=total_cost,
                cost_state=cost_state,
                billing_event_type=billing_event_type,
                billable_units=1.0 if billing_event_type == 'chargeable' else 0.0
            )
        except Exception as e:
            logger.error(f"[IA-Ledger Error] Falha ao salvar AIUsageLedger: {e}")

    return analysis_log


VISUAL_INSPECTION_PROMPT_V2 = """Você é um assistente de análise visual para vistorias de imóveis para locação.

OBJETIVO
Avalie somente a condição visual APARENTE do item indicado na fotografia.
A ausência de anomalia também é um resultado válido e esperado.
NÃO presuma que toda fotografia contém defeito.

PRINCÍPIO CENTRAL
Analise tanto a possibilidade de existir uma anomalia quanto a possibilidade de NÃO existir nenhuma anomalia aparente.

Não procure defeitos apenas para preencher o relatório.
Não transforme pequenas variações naturais do material em defeitos.
Não considere, por si só, como anomalia:
- textura natural;
- variação normal de tonalidade;
- sombra;
- reflexo;
- iluminação desigual;
- granulação da imagem;
- marcas naturais do processo de fabricação;
- pequenas irregularidades normais do acabamento que não indiquem deterioração relevante.

Uma anomalia somente deve ser relatada quando existir evidência visual suficiente de uma alteração relevante na condição aparente do item.

CONTEXTO
Se o contexto identificar qual item deve ser avaliado, analise esse item.

Qualquer texto histórico ou descrição humana é apenas referência e NÃO é evidência visual atual.

Não assumir como verdade atual:
- funcionamento;
- falha mecânica;
- falha elétrica;
- vazamento oculto;
- causa;
- origem;
- responsabilidade;
- uso inadequado.

Fotografia estática não comprova funcionamento.

ANÁLISE VISUAL

1. Primeiro determine se o item está claramente visível.
2. Se o item estiver claramente visível e NÃO houver anomalia relevante visualmente comprovável:
   - status_sugerido = "Bom"
   - anomalia_identificada = "Nenhuma anomalia aparente"
3. Se houver desgaste ou imperfeição visual REAL e suficientemente evidente:
   - use "Regular" somente quando a alteração representar desgaste/imperfeição relevante, e não uma variação normal do material.
4. Se houver dano visual significativo:
   - use "Ruim".
5. Se houver não conformidade visual evidente:
   - use "Não Conforme".
6. Use "N/A" SOMENTE quando:
   - o item não estiver visível;
   - o item estiver obstruído;
   - a imagem estiver desfocada/escura demais;
   - ou não houver evidência suficiente para avaliar a condição visual do item.
7. NÃO use N/A simplesmente porque nenhuma anomalia foi encontrada.
8. NÃO use Regular apenas porque existe alguma pequena irregularidade estética.
9. Na dúvida entre:
   - anomalia real
   - versus textura, sombra, reflexo, iluminação ou variação natural,
   NÃO invente defeito.

DEFINIÇÕES DE STATUS

"Bom":
A condição aparente do item está preservada e não há anomalia visual relevante identificável na fotografia.
Bom NÃO significa perfeição absoluta.

"Regular":
Existe alteração visual leve e real, porém sem dano significativo.

"Ruim":
Existe dano visual significativo ou deterioração claramente perceptível.

"Não Conforme":
Existe não conformidade visual evidente ou item visualmente quebrado/incompleto quando essa condição pode ser comprovada pela fotografia.

"N/A":
Não é possível avaliar adequadamente o item pela fotografia.

GRAVIDADE
- Bom → baixa
- Regular → baixa ou media
- Ruim → media ou alta
- Não Conforme → alta
- N/A → baixa

ANOMALIA
Se não houver anomalia visual relevante:
anomalia_identificada = "Nenhuma anomalia aparente"

LEGENDA
A legenda deve descrever o estado visual observado sem inventar defeitos.

PRIVACIDADE
Não transcreva nomes, rostos, placas ou identificadores pessoais.

LIMITES
- item_detectado: até 4 palavras
- material_aparente: até 3 palavras
- anomalia_identificada: até 15 palavras
- legenda_curta: até 8 palavras

FORMATO
Retorne somente JSON válido conforme o schema existente.
"""

# Modelos validados que estão respondendo na versão atual da API do Gemini
MODELS = [
    'gemini-3.8-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash-lite',
    'gemini-3-flash-preview',
]

RESPONSE_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "item_detectado": {"type": "STRING"},
        "material_aparente": {"type": "STRING"},
        "anomalia_identificada": {"type": "STRING"},
        "status_sugerido": {
            "type": "STRING",
            "enum": ["Bom", "Regular", "Ruim", "Não Conforme", "N/A"]
        },
        "legenda_curta": {"type": "STRING"},
        "gravidade": {
            "type": "STRING",
            "enum": ["baixa", "media", "alta"]
        }
    },
    "required": [
        "item_detectado", "material_aparente", "anomalia_identificada",
        "status_sugerido", "legenda_curta", "gravidade"
    ]
}


def analyze_image(
    image_bytes: bytes,
    mime_type: str = "image/webp",
    item_contexto: str = None,
    item=None,
    photo=None,
    inspection=None
) -> dict:
    """
    Analisa uma imagem de vistoria usando a IA do Google Gemini.
    """
    api_key = os.environ.get('GEMINI_API_KEY', '')
    if not api_key:
        raise ValueError("GEMINI_API_KEY não configurada no ambiente do servidor.")

    client = genai.Client(api_key=api_key)

    errors = []
    correlation_id = uuid.uuid4()

    for attempt_count, model_name in enumerate(MODELS, 1):
        response = None
        try:
            api_attempt = False
            logger.info(f"[IA] Tentando modelo: {model_name}")
            b_data = image_bytes

            prompt_parts = [
                types.Part.from_text(text="Analise a imagem a seguir preenchendo o schema JSON solicitado."),
            ]
            if item_contexto:
                prompt_parts.append(types.Part.from_text(text=f"Contexto/Item a ser avaliado obrigatoriamente: {item_contexto}"))
                
            prompt_parts.append(
                types.Part.from_bytes(
                    data=b_data,
                    mime_type=mime_type,
                )
            )

            api_attempt = True
            response = client.models.generate_content(
                model=model_name,
                contents=[types.Content(parts=prompt_parts)],
                config=types.GenerateContentConfig(
                    system_instruction=VISUAL_INSPECTION_PROMPT_V2,
                    temperature=0.2,
                    response_mime_type="application/json",
                    response_schema=RESPONSE_SCHEMA,
                ),
            )

            if not response.text:
                raise ValueError("A IA não retornou nenhuma análise")

            # Salva exatamente a string crua retornada
            raw_json_str = response.text
            raw_parsed = json.loads(raw_json_str) 
            
            # Injeta o contexto no dicionário para a função de validação (sem salvar no BD raw)
            val_input = dict(raw_parsed)
            val_input["_item_contexto_injetado"] = item_contexto
            
            fallback_used = attempt_count > 1
            raw_parsed["_fallback_info"] = {
                "primary_model": MODELS[0],
                "model_used": model_name,
                "fallback_used": fallback_used,
                "fallback_reason": " | ".join(errors) if errors else None,
                "attempt_count": attempt_count
            }
            
            # --- COERÇÃO LÓGICA (GUARDRAILS) ---
            result = _validate_and_normalize_simple(val_input)
            
            if fallback_used:
                result["requires_human_review"] = True
                
            result["correlation_id"] = str(correlation_id)
            result["raw_response"] = raw_parsed
                
            logger.info(f"[IA] Sucesso com modelo: {model_name}")
            
            _log_ai_call(
                correlation_id=correlation_id,
                analysis_type="simple",
                model_used=model_name,
                status_str="success",
                error_msg=None,
                raw_json=raw_parsed,
                response=response,
                prompt_version="v2.0",
                schema_version="v1.0",
                inspection=inspection,
                item=item,
                photo=photo,
                is_api_attempt=True,
                error_category=None,
                billing_event_type="chargeable"
            )
            
            return result

        except Exception as e:
            msg = str(e)
            errors.append(f"{model_name}: {msg}")
            logger.warning(f"[IA] Falha com {model_name}: {msg}")
            
            # Registra o erro no banco
            _log_ai_call(
                correlation_id=correlation_id,
                analysis_type="simple",
                model_used=model_name,
                status_str="error",
                error_msg=msg,
                raw_json=None,
                response=locals().get('response', None), # envia a resposta se tiver falhado no json.loads
                prompt_version="v2.0",
                schema_version="v1.0",
                inspection=inspection,
                item=item,
                photo=photo,
                is_api_attempt=locals().get("api_attempt", False)
            )
            continue

    raise Exception(
        f"Todos os modelos falharam. Tente novamente em alguns minutos. "
        f"Detalhes: {' | '.join(errors)}"
    )

# =====================================================================
# DELTA ANALYSIS (VISTORIA DE SAÍDA)
# =====================================================================

DELTA_SYSTEM_PROMPT_V2 = """Você é um assistente de análise visual comparativa para vistorias de imóveis para locação.

OBJETIVO
Compare as duas fotografias do mesmo item, registradas na vistoria de entrada e na vistoria de saída. Identifique alterações visuais físicas e reais sustentadas EXCLUSIVAMENTE pelas imagens. Retorne somente o JSON definido pelo schema fornecido.

A ausência de alteração também é um resultado válido e esperado. NÃO presuma que toda comparação contém uma alteração.
Não procure uma mudança apenas porque a tarefa é uma comparação.

ENTRADAS
- Imagem 1: vistoria de entrada.
- Imagem 2: vistoria de saída.
- Item: {item_detectado_entrada}
- Material registrado na entrada: {material_aparente_entrada}
- Status confirmado na entrada: {status_entrada_confirmado}
- Anomalia registrada na entrada: {anomalia_identificada_entrada}
- Tempo de locação em meses: {tempo_locacao_meses}

O registro da entrada é contexto complementar, não prova visual atual. O texto pode não registrar todos os detalhes. Examine diretamente a Imagem 1 e a Imagem 2.

PRINCÍPIO VISUAL CENTRAL
Não transforme em mudança física real as seguintes diferenças:
- iluminação desigual;
- sombra;
- reflexo;
- perspectiva / ângulo;
- compressão da imagem;
- foco;
- textura aparente;
- variação natural de tonalidade.

Se a diferença puder ser razoavelmente explicada por qualquer um dos fatores fotográficos acima, use "indeterminado".
Uma alteração só deve ser classificada como "novo" ou "agravamento" quando houver evidência visual suficiente nas duas imagens comparadas de que houve mudança material no item.

GATE DE QUALIDADE
comparacao_possivel: false quando não for possível comparar o mesmo elemento com confiança suficiente (ângulo muito diferente, oclusão, baixa resolução). Diferenças leves não impedem a comparação se a região continuar visível.

Quando comparacao_possivel = false:
- classificacao_comparativa: "indeterminado"
- desgaste_natural: "indeterminado"
- descricao_comparativa: "Comparação não realizada — imagem inconclusiva"
- observacao_para_revisao_humana: "Requer nova foto para avaliação"

CLASSIFICAÇÃO COMPARATIVA
- "sem_alteracao_relevante": não há alteração física relevante visível entre as fotos. Não significa perfeição absoluta.
- "preexistente_sem_alteracao": anomalia já visível na Imagem 1 permanece sem agravamento relevante na Imagem 2.
- "novo": alteração física REAL e RELEVANTE visível na Imagem 2, não presente na Imagem 1, com evidência clara.
- "agravamento": anomalia da Imagem 1 apresenta piora física EVIDENTE na Imagem 2.
- "indeterminado": não há evidência suficiente ou o ângulo/luz impede conclusão.

Não transforme ausência de evidência em novo dano.
Não transforme uma descrição humana da entrada em prova de agravamento se a foto não comprovar.

DESGASTE NATURAL
Só se aplica quando classificacao_comparativa for "novo" ou "agravamento". Se for outro, use "indeterminado".
- "sim": alteração compatível com uso e tempo (ex: amarelamento, leve descoloração, riscos superficiais rasos).
- "nao": dano incompatível (ex: furo novo, peça quebrada, mancha profunda).
- "indeterminado": evidência insuficiente. Nunca presuma "sim" por falta de evidência.

Tempo de locação é apenas contexto. Não infira causa.

LIMITES DA ANÁLISE
Não assuma como verdade atual: funcionamento, falha mecânica, elétrica ou vazamento oculto.
Fotografia estática não comprova funcionamento.
Não invente defeitos, causas, dimensões, custos, origem, responsabilidade ou culpa.
Não atribua cobrança, indenização ou conclusão jurídica.
A IA NÃO deve diagnosticar natureza estrutural.

PRIVACIDADE
Não transcreva nomes, rostos, placas ou identificadores. Não avalie hábitos dos moradores.

CAMPOS DE SAÍDA
- descricao_comparativa: até 12 palavras.
- observacao_para_revisao_humana: nota curta, neutra — nunca determina cobrança.

FORMATO
Retorne apenas um objeto JSON válido, compatível com o schema fornecido. Sem markdown, comentários ou campos adicionais.
"""

DELTA_RESPONSE_SCHEMA = {
    "type": "OBJECT",
    "properties": {
        "comparacao_possivel": {"type": "BOOLEAN"},
        "classificacao_comparativa": {
            "type": "STRING",
            "enum": ["sem_alteracao_relevante", "preexistente_sem_alteracao", "novo", "agravamento", "indeterminado"]
        },
        "desgaste_natural": {
            "type": "STRING",
            "enum": ["sim", "nao", "indeterminado"]
        },
        "descricao_comparativa": {"type": "STRING"},
        "observacao_para_revisao_humana": {"type": "STRING"}
    },
    "required": [
        "comparacao_possivel", "classificacao_comparativa", "desgaste_natural",
        "descricao_comparativa", "observacao_para_revisao_humana"
    ]
}

def _detect_mime_from_bytes(b_data: bytes) -> str:
    try:
        header = b_data[:32]
        if header.startswith(b"\x89PNG\r\n\x1a\n"):
            return "image/png"
        elif header.startswith(b"\xff\xd8\xff"):
            return "image/jpeg"
        elif header.startswith(b"GIF87a") or header.startswith(b"GIF89a"):
            return "image/gif"
        elif header.startswith(b"RIFF") and header[8:12] == b"WEBP":
            return "image/webp"
    except Exception:
        pass
    return None


def analyze_image_delta(
    img_entrada_bytes: bytes,
    img_saida_bytes: bytes,
    context: dict,
    mime_type: str = "image/webp",
    item=None,
    photo=None,
    inspection=None,
    delta_analysis=None
) -> dict:
    """
    Analisa a diferença entre duas fotos do mesmo item (Entrada vs Saída).
    
    Args:
        img_entrada_bytes: A imagem de entrada em bytes.
        img_saida_bytes: A imagem de saída em bytes.
        context: Dicionário com os dados registrados na entrada:
                 {
                    "item_detectado_entrada": str,
                    "material_aparente_entrada": str,
                    "status_sugerido_entrada": str,
                    "anomalia_identificada_entrada": str,
                    "tempo_locacao_meses": int
                 }
        mime_type: O tipo MIME das imagens.
        item: InspectionItem correspondente para auditoria.
        photo: Photo correspondente para auditoria.
        inspection: Inspection correspondente para auditoria.
        delta_analysis: DeltaAnalysis correspondente para auditoria.
    
    Returns:
        dict com o resultado da análise delta, correlation_id e raw_response.
    """
    gemini_api_key = os.environ.get('GEMINI_API_KEY', '')
    ds_api_key = os.environ.get('DEEPSEEK_API_KEY', '')
    if not ds_api_key and not gemini_api_key:
        raise ValueError("Nenhum provedor de IA configurado (DEEPSEEK_API_KEY ou GEMINI_API_KEY).")

    # Injeta o contexto no prompt
    prompt = DELTA_SYSTEM_PROMPT_V2.format(
        item_detectado_entrada=context.get('item_detectado_entrada', 'Não informado'),
        material_aparente_entrada=context.get('material_aparente_entrada', 'Não informado'),
        status_entrada_confirmado=context.get('status_entrada_confirmado', 'Não informado'),
        anomalia_identificada_entrada=context.get('anomalia_identificada_entrada', 'Não informado'),
        tempo_locacao_meses=context.get('tempo_locacao_meses', 12)
    )

    errors = []
    correlation_id = uuid.uuid4()

    # --- TENTATIVA PRIMÁRIA (DEEPSEEK-FLASH) ---
    ds_attempted = False  # True somente se a chamada HTTP foi realmente disparada

    if ds_api_key:
        try:
            logger.info("[IA-Delta] Tentando modelo principal: deepseek-flash")
            import openai

            # --- FASE 1: Validação local (pré-chamada) ---
            ds_mime_entrada = _detect_mime_from_bytes(img_entrada_bytes)
            ds_mime_saida = _detect_mime_from_bytes(img_saida_bytes)

            if not ds_mime_entrada or not ds_mime_saida:
                raise ValueError(
                    f"MIME indetectável (entrada={ds_mime_entrada}, saída={ds_mime_saida}). "
                    "Formatos suportados: PNG, JPEG, WebP, GIF."
                )

            ds_client = openai.OpenAI(
                api_key=ds_api_key,
                base_url="https://api.deepseek.com"
            )

            ds_prompt = prompt + "\n\nSCHEMA JSON ESPERADO:\n" + json.dumps(
                DELTA_RESPONSE_SCHEMA, indent=2, ensure_ascii=False
            )

            # Para enviar na API REST do DeepSeek (OpenAI-compatible) como image_url precisamos codificar para base64
            import base64
            b64_entrada = base64.b64encode(img_entrada_bytes).decode('utf-8')
            b64_saida = base64.b64encode(img_saida_bytes).decode('utf-8')

            # --- FASE 2: Chamada à API (a partir daqui conta como tentativa) ---
            ds_attempted = True
            ds_response = ds_client.chat.completions.create(
                model="deepseek-flash",
                response_format={"type": "json_object"},
                messages=[
                    {
                        "role": "system",
                        "content": ds_prompt
                    },
                    {
                        "role": "user",
                        "content": [
                            {"type": "text", "text": "Imagem 1 (Entrada do Inquilino):"},
                            {"type": "image_url", "image_url": {"url": f"data:{ds_mime_entrada};base64,{b64_entrada}", "detail": "low"}},
                            {"type": "text", "text": "Imagem 2 (Saída do Inquilino):"},
                            {"type": "image_url", "image_url": {"url": f"data:{ds_mime_saida};base64,{b64_saida}", "detail": "low"}},
                            {"type": "text", "text": "Gere o schema JSON de Delta Analysis preenchido."}
                        ]
                    }
                ],
                temperature=0.2,
                reasoning_effort="none",
                max_tokens=512,
                stream=False,
                timeout=20.0
            )

            # --- FASE 3: Parsing da resposta ---
            raw_json_str = ds_response.choices[0].message.content
            raw_parsed = json.loads(re.sub(r'```json\n|\n```', '', raw_json_str).strip())

            raw_parsed["_fallback_info"] = {
                "primary_model": "deepseek-flash",
                "model_used": "deepseek-flash",
                "fallback_used": False,
                "fallback_reason": None,
                "attempt_count": 1
            }

            result = _validate_and_normalize_delta(raw_parsed)
            result["correlation_id"] = str(correlation_id)
            result["raw_response"] = raw_parsed

            logger.info("[IA-Delta] Sucesso com modelo: deepseek-flash")

            _log_ai_call(
                correlation_id=correlation_id,
                analysis_type="delta",
                model_used="deepseek-flash",
                status_str="success",
                error_msg=None,
                raw_json=raw_parsed,
                response=ds_response,
                is_api_attempt=True,
                error_category=None,
                billing_event_type="chargeable",
                prompt_version="v2.0",
                schema_version="v1.0",
                inspection=inspection,
                item=item,
                photo=photo,
                delta_analysis=delta_analysis
            )

            return result

        except json.JSONDecodeError as e:
            # Erro de parsing do JSON retornado pela API.
            ds_attempted = True  # Se chegou aqui, a API respondeu algo
            msg = f"[parsing] JSONDecodeError: {str(e)[:200]}"
            errors.append(f"deepseek-flash: {msg}")
            logger.warning(f"[IA-Delta] Resposta inválida do deepseek-flash: {msg}")

            _log_ai_call(
                correlation_id=correlation_id,
                analysis_type="delta",
                model_used="deepseek-flash",
                status_str="error",
                error_msg=msg,
                raw_json=None,
                response=locals().get("ds_response", None),
                is_api_attempt=True,
                error_category="parsing",
                billing_event_type="internal_error",
                prompt_version="v2.0",
                schema_version="v1.0",
                inspection=inspection,
                item=item,
                photo=photo,
                delta_analysis=delta_analysis
            )

        except ValueError as e:
            # Erro de validação/MIME/configuração ANTES da chamada à API (ou outro ValueError)
            error_category = "validation" if not ds_attempted else "parsing"
            msg = f"[{error_category}] ValueError: {str(e)[:200]}"
            errors.append(f"deepseek-flash: {msg}")
            logger.warning(f"[IA-Delta] Falha de {error_category} com deepseek-flash: {msg}")

            _log_ai_call(
                correlation_id=correlation_id,
                analysis_type="delta",
                model_used="deepseek-flash",
                status_str="error",
                error_msg=msg,
                raw_json=None,
                response=locals().get("ds_response", None) if ds_attempted else None,
                is_api_attempt=ds_attempted,
                error_category=error_category,
                billing_event_type="internal_error",
                prompt_version="v2.0",
                schema_version="v1.0",
                inspection=inspection,
                item=item,
                photo=photo,
                delta_analysis=delta_analysis
            )

        except Exception as e:
            error_type = type(e).__name__

            # Classificar a categoria do erro
            if "Timeout" in error_type or "timeout" in str(e).lower():
                error_category = "timeout"
            elif "AuthenticationError" in error_type:
                error_category = "auth"
            elif "APIConnectionError" in error_type or "ConnectionError" in error_type or "ConnectError" in error_type:
                error_category = "network"
            elif "APIStatusError" in error_type:
                error_category = "api_http"
            elif ds_attempted:
                error_category = "api_runtime"
            else:
                error_category = "config"

            msg = f"[{error_category}] {error_type}: {str(e)[:200]}"
            errors.append(f"deepseek-flash: {msg}")
            logger.warning(f"[IA-Delta] Falha ({error_category}) com deepseek-flash: {msg}")

            _log_ai_call(
                correlation_id=correlation_id,
                analysis_type="delta",
                model_used="deepseek-flash",
                status_str="error",
                error_msg=msg,
                raw_json=None,
                response=locals().get("ds_response", None) if ds_attempted else None,
                is_api_attempt=ds_attempted,
                error_category=error_category,
                billing_event_type="non_chargeable_fallback",
                prompt_version="v2.0",
                schema_version="v1.0",
                inspection=inspection,
                item=item,
                photo=photo,
                delta_analysis=delta_analysis
            )

    # --- FALLBACK PARA MODELOS GEMINI ---
    if not gemini_api_key:
        errors.append("gemini: GEMINI_API_KEY não configurada no ambiente do servidor.")
        raise Exception(
            f"Todos os modelos falharam no Delta Analysis. Tente novamente. "
            f"Detalhes: {' | '.join(errors)}"
        )

    client = genai.Client(api_key=gemini_api_key)

    for attempt_count_loop, model_name in enumerate(MODELS, 1):
        response = None
        # Conta a tentativa real: soma 1 somente se o DeepSeek fez chamada efetiva à API
        attempt_count = attempt_count_loop + (1 if ds_attempted else 0)

        try:
            logger.info(f"[IA-Delta] Tentando modelo: {model_name}")
            
            gemini_attempted = True
            response = client.models.generate_content(
                model=model_name,
                contents=[
                    types.Content(
                        parts=[
                            types.Part.from_text(text="Imagem 1 (Entrada do Inquilino):"),
                            types.Part.from_bytes(
                                data=img_entrada_bytes,
                                mime_type=mime_type,
                            ),
                            types.Part.from_text(text="Imagem 2 (Saída do Inquilino):"),
                            types.Part.from_bytes(
                                data=img_saida_bytes,
                                mime_type=mime_type,
                            ),
                            types.Part.from_text(text="Gere o schema JSON de Delta Analysis preenchido."),
                        ]
                    )
                ],
                config=types.GenerateContentConfig(
                    system_instruction=prompt,
                    temperature=0.2,
                    response_mime_type="application/json",
                    response_schema=DELTA_RESPONSE_SCHEMA,
                ),
            )

            if not response.text:
                raise ValueError("A IA não retornou nenhuma análise")

            raw_json_str = response.text
            raw_parsed = json.loads(raw_json_str)

            # --- COERÇÃO LÓGICA (GUARDRAILS) ---
            # Fallback é true se houve tentativa prévia (DeepSeek ou outro Gemini)
            fallback_used = attempt_count > 1
            raw_parsed["_fallback_info"] = {
                "primary_model": "deepseek-flash" if ds_api_key else MODELS[0],
                "model_used": model_name,
                "fallback_used": fallback_used,
                "fallback_reason": " | ".join(errors) if errors else None,
                "attempt_count": attempt_count
            }

            result = _validate_and_normalize_delta(raw_parsed)

            if fallback_used:
                result["requires_human_review"] = True

            result["correlation_id"] = str(correlation_id)
            result["raw_response"] = raw_parsed

            logger.info(f"[IA-Delta] Sucesso com modelo: {model_name}")

            _log_ai_call(
                correlation_id=correlation_id,
                analysis_type="delta",
                model_used=model_name,
                status_str="success",
                error_msg=None,
                raw_json=raw_parsed,
                response=response,
                prompt_version="v2.0",
                schema_version="v1.0",
                inspection=inspection,
                item=item,
                photo=photo,
                is_api_attempt=True,
                error_category=None,
                billing_event_type="chargeable",
                delta_analysis=delta_analysis
            )

            return result

        except Exception as e:
            msg = str(e)
            errors.append(f"{model_name}: {msg}")
            logger.warning(f"[IA-Delta] Falha com {model_name}: {msg}")

            _log_ai_call(
                correlation_id=correlation_id,
                analysis_type="delta",
                model_used=model_name,
                status_str="error",
                error_msg=msg,
                raw_json=None,
                response=locals().get('response', None),
                prompt_version="v2.0",
                schema_version="v1.0",
                inspection=inspection,
                item=item,
                photo=photo,
                is_api_attempt=locals().get("gemini_attempted", False),
                error_category="network",
                billing_event_type="non_chargeable_fallback",
                delta_analysis=delta_analysis
            )
            continue

    raise Exception(
        f"Todos os modelos falharam no Delta Analysis. Tente novamente. "
        f"Detalhes: {' | '.join(errors)}"
    )

