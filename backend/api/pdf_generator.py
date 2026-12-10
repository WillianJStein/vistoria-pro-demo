import io
import logging
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas
from reportlab.lib import colors
from reportlab.lib.utils import ImageReader
from PIL import Image as PILImage, ImageOps
from .models import Inspection
from .storage_adapter import get_photo_bytes

logger = logging.getLogger(__name__)

class NumberedCanvas(canvas.Canvas):
    """
    Canvas de dois passos que computa o total de páginas e desenha
    cabeçalhos e rodapés consistentes com paginação ('Página X de Y') em todas as páginas.
    """
    def __init__(self, *args, company_name="Vistoria Pro", **kwargs):
        super().__init__(*args, **kwargs)
        self._saved_page_states = []
        self._company_name = company_name or "Vistoria Pro"

    def showPage(self):
        self._saved_page_states.append(dict(self.__dict__))
        self._startPage()

    def save(self):
        num_pages = len(self._saved_page_states)
        for state in self._saved_page_states:
            self.__dict__.update(state)
            self.draw_page_decorations(num_pages)
            super().showPage()
        super().save()

    def draw_page_decorations(self, page_count):
        self.saveState()
        page_width, page_height = self._pagesize
        margin = 20 * mm

        # Rodapé em todas as páginas
        self.setFont("Helvetica", 8)
        self.setFillColorRGB(0.45, 0.45, 0.45)
        self.drawString(margin, 10 * mm, f"{self._company_name} — Laudo Técnico")
        self.drawRightString(page_width - margin, 10 * mm, f"Página {self._pageNumber} de {page_count}")
        
        # Linha divisória do rodapé
        self.setStrokeColorRGB(0.88, 0.88, 0.88)
        self.setLineWidth(0.4)
        self.line(margin, 14 * mm, page_width - margin, 14 * mm)

        # Cabeçalho compacto em páginas subsequentes (página 2 em diante)
        if self._pageNumber > 1:
            self.setFont("Helvetica-Bold", 8)
            self.setFillColorRGB(0.2, 0.2, 0.2)
            self.drawString(margin, page_height - 12 * mm, f"{self._company_name.upper()} — LAUDO DE VISTORIA")
            self.setStrokeColorRGB(0.88, 0.88, 0.88)
            self.setLineWidth(0.4)
            self.line(margin, page_height - 14 * mm, page_width - margin, page_height - 14 * mm)

        self.restoreState()

def hex_to_rgb(hex_color):
    hex_color = hex_color.lstrip('#')
    return tuple(int(hex_color[i:i+2], 16) / 255.0 for i in (0, 2, 4))

def draw_wrapped_text(c, text, x, y, max_width, font_name="Helvetica", font_size=10):
    """Retorna o novo Y após desenhar o texto com quebra de linha."""
    if not text:
        return y
    c.setFont(font_name, font_size)
    text_object = c.beginText(x, y)
    
    words = str(text).split(' ')
    line = ""
    line_height = font_size * 1.2
    
    for word in words:
        test_line = f"{line} {word}".strip()
        width = c.stringWidth(test_line, font_name, font_size)
        if width > max_width and line != "":
            text_object.textLine(line)
            line = word
        else:
            line = test_line
            
    text_object.textLine(line)
    c.drawText(text_object)
    
    lines_drawn = (text_object.getY() - y) / -line_height
    return y - (lines_drawn * line_height)

def ensure_space(c, current_y, needed_height, margin, page_height):
    """Garante espaço vertical na página com folga para cabeçalho e rodapé."""
    bottom_limit = margin + 14 * mm  # Folga para a linha e texto do rodapé
    if current_y - needed_height < bottom_limit:
        c.showPage()
        return page_height - margin - 15 * mm  # Folga para o cabeçalho superior na página 2+
    return current_y

def _draw_photo_placeholder(c, x, y, width, height, title, subtitle, is_pending=False):
    """Desenha caixa visual explícita indicando foto pendente ou inacessível."""
    c.saveState()
    if is_pending:
        # Fundo avermelhado suave para foto pendente de upload
        c.setFillColorRGB(0.99, 0.95, 0.95)
        c.rect(x, y, width, height, fill=1, stroke=0)
        c.setStrokeColorRGB(0.95, 0.4, 0.4)
        c.setLineWidth(0.8)
        c.rect(x, y, width, height, fill=0, stroke=1)
        c.setFillColorRGB(0.85, 0.15, 0.15)
    else:
        # Fundo âmbar suave para foto temporariamente indisponível no storage
        c.setFillColorRGB(0.99, 0.97, 0.92)
        c.rect(x, y, width, height, fill=1, stroke=0)
        c.setStrokeColorRGB(0.9, 0.65, 0.2)
        c.setLineWidth(0.8)
        c.rect(x, y, width, height, fill=0, stroke=1)
        c.setFillColorRGB(0.8, 0.45, 0.1)

    c.setFont("Helvetica-Bold", 8)
    c.drawCentredString(x + (width / 2), y + (height / 2) + 2 * mm, title)
    c.setFont("Helvetica", 6.5)
    c.setFillColorRGB(0.45, 0.45, 0.45)
    c.drawCentredString(x + (width / 2), y + (height / 2) - 3 * mm, subtitle)
    c.restoreState()

def optimize_and_draw_photo(c, photo, x, y, width, height):
    """
    Otimiza a foto temporariamente para o PDF:
    - Corrige rotação EXIF de smartphones (ImageOps.exif_transpose).
    - Redimensiona proporcionalmente para no máximo 1200x1200px sem distorção.
    - Comprime em JPEG de alta qualidade técnica (82) na memória.
    - Centraliza a imagem na moldura (retrato ou paisagem).
    - Libera imediatamente os buffers e objetos PIL da memória.
    Retorna tupla (sucesso: bool, erro: str | None).
    """
    # 1. Foto pendente de upload (sem storage_key e sem url)
    if not getattr(photo, 'storage_key', None) and not getattr(photo, 'url', None):
        _draw_photo_placeholder(c, x, y, width, height,
                                title="[UPLOAD PENDENTE]",
                                subtitle="Foto não sincronizada antes da emissão",
                                is_pending=True)
        return False, "Upload pendente"

    image = None
    img_temp = None
    try:
        image_data = get_photo_bytes(photo)
        if not image_data:
            raise ValueError("Bytes vazios recebidos do armazenamento.")

        raw_stream = io.BytesIO(image_data)
        image = PILImage.open(raw_stream)

        # Corrige orientação EXIF (fotos verticais de smartphone)
        image = ImageOps.exif_transpose(image)

        # Trata transparência e canal alfa (PNG/WebP/GIF) compondo sobre fundo branco antes de converter para RGB
        has_alpha = False
        if image.mode in ('RGBA', 'LA'):
            has_alpha = True
        elif image.mode == 'P' and 'transparency' in image.info:
            has_alpha = True
        elif 'A' in image.getbands():
            has_alpha = True

        if has_alpha:
            if image.mode != 'RGBA':
                image = image.convert('RGBA')
            background = PILImage.new('RGBA', image.size, (255, 255, 255, 255))
            image = PILImage.alpha_composite(background, image).convert('RGB')
        elif image.mode != 'RGB':
            image = image.convert('RGB')

        orig_w, orig_h = image.size

        # Redimensionamento proporcional (máx 1200px na maior dimensão)
        max_dimension = 1200
        if orig_w > max_dimension or orig_h > max_dimension:
            image.thumbnail((max_dimension, max_dimension), PILImage.Resampling.LANCZOS)

        # Buffer temporário para embedding no ReportLab
        img_temp = io.BytesIO()
        image.save(img_temp, format='JPEG', quality=82, optimize=True)
        img_temp.seek(0)

        # Fundo neutro suave
        c.setFillColorRGB(0.97, 0.98, 0.99)
        c.rect(x, y, width, height, fill=1, stroke=0)

        # Centralização proporcional na moldura (sem distorção nem corte)
        cur_w, cur_h = image.size
        scale = min(width / cur_w, height / cur_h)
        draw_w = cur_w * scale
        draw_h = cur_h * scale
        offset_x = (width - draw_w) / 2
        offset_y = (height - draw_h) / 2

        img_reader = ImageReader(img_temp)
        c.drawImage(img_reader, x + offset_x, y + offset_y, draw_w, draw_h)

        # Borda suave
        c.setStrokeColorRGB(0.85, 0.85, 0.85)
        c.setLineWidth(0.5)
        c.rect(x, y, width, height, fill=0, stroke=1)

        return True, None
    except Exception as e:
        logger.warning(f"[PDF Gen] Falha ao carregar foto {getattr(photo, 'id', 'desconhecida')}: {e}")
        _draw_photo_placeholder(c, x, y, width, height,
                                title="[FOTO INDISPONÍVEL]",
                                subtitle="Falha ao acessar imagem no armazenamento",
                                is_pending=False)
        return False, f"Falha de acesso ao armazenamento: {str(e)[:40]}"
    finally:
        # Liberação imediata de memória após o desenho do quadro
        if image is not None:
            try:
                image.close()
            except Exception:
                pass
        if img_temp is not None:
            try:
                img_temp.close()
            except Exception:
                pass

def handle_image_photo(c, photo, x, y, width, height):
    """Wrapper de compatibilidade para optimize_and_draw_photo."""
    success, _ = optimize_and_draw_photo(c, photo, x, y, width, height)
    return success

def generate_inspection_pdf(inspection: Inspection):
    """
    Gera o PDF usando ReportLab com NumberedCanvas, otimização de imagens,
    preservação de orientação, paginação completa e transparência de evidências.
    Retorna o buffer de bytes do PDF.
    """
    buffer = io.BytesIO()
    
    # Configurações do Documento A4
    page_width, page_height = A4
    margin = 20 * mm
    content_width = page_width - (margin * 2)
    
    company_display_name = (
        inspection.company_name
        or (inspection.tenant.name if getattr(inspection, 'tenant', None) else None)
        or "Vistoria Pro"
    )
    c = NumberedCanvas(buffer, pagesize=A4, company_name=company_display_name)
    current_y = page_height - margin
    
    # Rastreamento de integridade fotográfica
    missing_photos = []
    total_photos_count = 0
    successful_photos_count = 0

    # =========================================================================
    # CABEÇALHO / COVER
    # =========================================================================
    
    # Faixa superior preta
    c.setFillColorRGB(0.07, 0.07, 0.07) # #121212
    c.rect(0, page_height - (4*mm), page_width, 4*mm, fill=1, stroke=0)
    
    current_y -= 10*mm
    
    # Nome da Empresa / Tenant no cabeçalho do laudo
    c.setFillColorRGB(0.07, 0.07, 0.07)
    c.setFont("Helvetica-Bold", 24)
    c.drawString(margin, current_y, company_display_name.upper())
    
    current_y -= 8*mm
    
    # Subtítulo
    c.setFillColorRGB(0.4, 0.4, 0.4)
    c.setFont("Helvetica", 10)
    tipo_vistoria = "SAÍDA" if inspection.type == "saida" else "ENTRADA"
    c.drawString(margin, current_y, f"LAUDO DE VISTORIA TÉCNICA DE {tipo_vistoria}")
    
    current_y -= 6*mm
    c.setFillColorRGB(0.6, 0.6, 0.6)
    c.setFont("Helvetica", 8)
    codigo_text = f"Código: {getattr(inspection, 'inspection_code', None) or str(inspection.id)[:8].upper()}"
    c.drawString(margin, current_y, f"Documento gerado digitalmente para fins comprobatórios. {codigo_text}")
    
    current_y -= 14*mm
    
    # =========================================================================
    # DADOS DO IMÓVEL
    # =========================================================================
    c.setFillColorRGB(0.07, 0.07, 0.07)
    c.setFont("Helvetica-Bold", 12)
    c.drawString(margin, current_y, "DADOS DO IMÓVEL E DA LOCAÇÃO")
    
    # Linha azul
    c.setFillColorRGB(0.26, 0.52, 0.96) # #4285F4
    c.rect(margin, current_y - 2*mm, 15*mm, 1.5*mm, fill=1, stroke=0)
    
    current_y -= 10*mm
    
    full_address = f"{inspection.property_address or ''}, {inspection.property_number or 's/n'}"
    if inspection.property_complement:
        full_address += f" - {inspection.property_complement}"
    full_address += f" - {inspection.property_neighborhood or ''}, {inspection.property_city or ''} - {inspection.property_state or ''}"
    if getattr(inspection, 'property_zip', None):
        full_address += f" (CEP: {inspection.property_zip})"
    
    info_lines = [
        ("ENDEREÇO:", full_address),
        ("INQUILINO:", inspection.tenant_name or 'Não informado'),
        ("PROPRIETÁRIO:", inspection.landlord_name or 'Não informado'),
        ("VISTORIADOR:", inspection.inspector_name or 'Não informado'),
        ("EMPRESA:", company_display_name),
        ("DATA DA VISTORIA:", inspection.date.strftime('%d/%m/%Y') if inspection.date else 'N/A'),
    ]
    
    for label, value in info_lines:
        if value:
            c.setFont("Helvetica-Bold", 9)
            c.setFillColorRGB(0.47, 0.47, 0.47)
            c.drawString(margin, current_y, label)
            
            c.setFont("Helvetica", 9)
            c.setFillColorRGB(0.15, 0.15, 0.15)
            current_y = draw_wrapped_text(c, value, margin + 42*mm, current_y, content_width - 45*mm, "Helvetica", 9)
            current_y -= 5*mm
            
    current_y -= 5*mm
    c.setStrokeColorRGB(0.9, 0.9, 0.9)
    c.setLineWidth(0.3)
    c.line(margin, current_y, page_width - margin, current_y)
    current_y -= 10*mm
    
    # =========================================================================
    # CÔMODOS E ITENS
    # =========================================================================
    sections = inspection.sections.all()
    for section in sections:
        current_y = ensure_space(c, current_y, 40*mm, margin, page_height)
        
        # Cabeçalho da Seção
        c.setFillColorRGB(0.96, 0.96, 0.96)
        c.rect(margin - 5*mm, current_y - 3*mm, content_width + 10*mm, 10*mm, fill=1, stroke=0)
        
        c.setFillColorRGB(0.07, 0.07, 0.07)
        c.rect(margin - 5*mm, current_y - 3*mm, 2*mm, 10*mm, fill=1, stroke=0)
        
        c.setFont("Helvetica-Bold", 12)
        c.drawString(margin, current_y, str(section.name).upper())
        current_y -= 12*mm
        
        items = section.items.all()
        for item in items:
            current_y = ensure_space(c, current_y, 30*mm, margin, page_height)
            
            # Título do Item
            c.setFont("Helvetica-Bold", 10)
            c.setFillColorRGB(0.07, 0.07, 0.07)
            c.drawString(margin, current_y, str(item.name))
            
            # Status Badge
            if item.status == 'Bom':
                c.setFillColorRGB(0.2, 0.65, 0.32)
                status_text = 'BOM'
            elif item.status == 'Regular':
                c.setFillColorRGB(0.98, 0.73, 0.01)
                status_text = 'REGULAR'
            elif item.status in ('Ruim', 'Não Conforme'):
                c.setFillColorRGB(0.91, 0.26, 0.2)
                status_text = str(item.status).upper()
            else:
                c.setFillColorRGB(0.55, 0.55, 0.55)
                status_text = 'PENDENTE'
                
            c.roundRect(page_width - margin - 24*mm, current_y - 2*mm, 24*mm, 5*mm, 1*mm, fill=1, stroke=0)
            c.setFillColorRGB(1, 1, 1)
            c.setFont("Helvetica-Bold", 7)
            c.drawCentredString(page_width - margin - 12*mm, current_y, status_text)
            
            current_y -= 6*mm
            
            # Descrição do Item
            c.setFillColorRGB(0.3, 0.3, 0.3)
            current_y = draw_wrapped_text(c, item.description or 'Sem observações detalhadas.', margin + 5*mm, current_y, content_width - 10*mm, "Helvetica", 9)
            current_y -= 8*mm
            
            # Fotos do Item
            photos = item.photos.all()
            if photos.exists():
                photo_width = (content_width - 8*mm) / 2
                photo_height = photo_width * 0.75
                
                for i, photo in enumerate(photos):
                    total_photos_count += 1
                    current_y = ensure_space(c, current_y, photo_height + 15*mm, margin, page_height)
                    
                    x_pos = margin if i % 2 == 0 else margin + photo_width + 8*mm
                    y_photo = current_y - photo_height
                    
                    # Desenho e otimização da foto com fallback explícito
                    success, err_msg = optimize_and_draw_photo(c, photo, x_pos, y_photo, photo_width, photo_height)
                    if success:
                        successful_photos_count += 1
                    else:
                        missing_photos.append({
                            'photo_id': str(photo.id),
                            'section': section.name,
                            'item': item.name,
                            'reason': err_msg or 'Indisponível'
                        })
                        
                    if photo.description:
                        c.setFont("Helvetica-Oblique", 7)
                        c.setFillColorRGB(0.45, 0.45, 0.45)
                        draw_wrapped_text(c, photo.description, x_pos, y_photo - 4*mm, photo_width, "Helvetica-Oblique", 7)
                        
                    if i % 2 != 0 or i == len(photos) - 1:
                        current_y -= (photo_height + 12*mm)

            current_y -= 5*mm
            c.setStrokeColorRGB(0.95, 0.95, 0.95)
            c.setLineWidth(0.3)
            c.line(margin, current_y, page_width - margin, current_y)
            current_y -= 8*mm

    # Se houve fotos pendentes ou inacessíveis, inclui a ressalva na última página se houver espaço
    if missing_photos:
        current_y = ensure_space(c, current_y, 35*mm, margin, page_height)
        c.saveState()
        alert_height = 14*mm + min(len(missing_photos), 4) * 4*mm
        c.setFillColorRGB(0.99, 0.96, 0.90)
        c.roundRect(margin, current_y - alert_height, content_width, alert_height, 2*mm, fill=1, stroke=0)
        c.setStrokeColorRGB(0.9, 0.65, 0.15)
        c.setLineWidth(0.8)
        c.roundRect(margin, current_y - alert_height, content_width, alert_height, 2*mm, fill=0, stroke=1)

        c.setFillColorRGB(0.8, 0.35, 0.05)
        c.setFont("Helvetica-Bold", 9)
        c.drawString(margin + 5*mm, current_y - 6*mm, f"RESSALVA DE INTEGRIDADE: {len(missing_photos)} FOTO(S) COM RESTRIÇÃO")

        c.setFont("Helvetica", 7.5)
        c.setFillColorRGB(0.3, 0.25, 0.15)
        c.drawString(margin + 5*mm, current_y - 10*mm, "As seguintes fotos estavam pendentes de envio ou inacessíveis no momento da emissão:")

        alert_y = current_y - 14*mm
        for mp in missing_photos[:4]:
            c.drawString(margin + 8*mm, alert_y, f"• {mp['section']} > {mp['item']}: {mp['reason']}")
            alert_y -= 4*mm

        if len(missing_photos) > 4:
            c.drawString(margin + 8*mm, alert_y, f"• ... e mais {len(missing_photos) - 4} outra(s) foto(s).")

        c.restoreState()
        current_y -= (alert_height + 6*mm)

    c.showPage()
    c.save()
    buffer.seek(0)
    
    # Anexa metadados úteis para o endpoint de download
    buffer.total_photos = total_photos_count
    buffer.successful_photos = successful_photos_count
    buffer.missing_photos = missing_photos
    
    return buffer
