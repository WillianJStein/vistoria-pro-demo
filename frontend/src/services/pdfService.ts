import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { format } from 'date-fns';
import { ptBR } from 'date-fns/locale';
import { InspectionReport } from '../types';

// Helper to compress/resize images to prevent PDF export failures
const compressImage = (base64Str: string, maxWidth = 1024, maxHeight = 1024): Promise<string> => {
  return new Promise((resolve) => {
    // If it's not a base64 image string, just return it
    if (!base64Str || !base64Str.startsWith('data:image')) {
      return resolve(base64Str);
    }

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.src = base64Str;
    
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        let width = img.width;
        let height = img.height;

        // Calculate new dimensions while maintaining aspect ratio
        if (width > height) {
          if (width > maxWidth) {
            height *= maxWidth / width;
            width = maxWidth;
          }
        } else {
          if (height > maxHeight) {
            width *= maxHeight / height;
            height = maxHeight;
          }
        }

        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d', { alpha: false }); // Disable alpha for better performance
        
        if (!ctx) {
          return resolve(base64Str);
        }

        // Fill background with white (in case of transparent PNGs being converted to JPEG)
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        
        ctx.drawImage(img, 0, 0, width, height);
        
        // Use a slightly lower quality for high-res images to save memory
        // 0.6 is a good balance between quality and size
        const compressed = canvas.toDataURL('image/jpeg', 0.6);
        resolve(compressed);
      } catch (e) {
        console.error('Error during canvas compression:', e);
        resolve(base64Str); // Fallback
      }
    };
    
    img.onerror = () => {
      console.error('Error loading image for compression');
      resolve(base64Str);
    };
  });
};

// Helper to load image from URL and convert to base64
const getBase64FromUrl = async (url: string): Promise<string | null> => {
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const blob = await response.blob();
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.readAsDataURL(blob);
      reader.onloadend = () => resolve(reader.result as string);
      reader.onerror = () => resolve(null);
    });
  } catch (e) {
    console.warn('Error fetching image for PDF:', url, e);
    return null;
  }
};

export const generatePDF = async (report: InspectionReport) => {
  try {
    console.log('Generating PDF for report:', report.id);
    const doc = new jsPDF({
      orientation: 'p',
      unit: 'mm',
      format: 'a4',
      putOnlyUsedFonts: true,
      floatPrecision: 16
    });

    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = 20;
    const contentWidth = pageWidth - (margin * 2);

    let currentY = 0;

    const ensureSpace = (neededHeight: number) => {
      if (currentY + neededHeight > pageHeight - 25) {
        doc.addPage();
        currentY = margin;
        return true;
      }
      return false;
    };

    // --- 1. Informações Gerais (Cover Page) ---
    console.log('Processing cover page...');
    
    // Header Accent (Top)
    doc.setFillColor(18, 18, 18);
    doc.rect(0, 0, pageWidth, 4, 'F');
    
    // Logo Handling
    let logoToUse = report.companyLogo;

    if (logoToUse) {
      try {
        const isPng = logoToUse.toLowerCase().includes('png') || logoToUse.startsWith('data:image/png');
        const format = isPng ? 'PNG' : 'JPEG';
        doc.addImage(logoToUse, format, margin, 20, 30, 30, undefined, 'FAST');
      } catch (e) {
        drawFallbackLogo(doc, margin, 35);
      }
    } else {
      drawFallbackLogo(doc, margin, 35);
    }
    
    doc.setTextColor(18, 18, 18);
    doc.setFontSize(24);
    doc.setFont('helvetica', 'bold');
    doc.text((report.companyName || 'Vistoria Pro').toUpperCase(), margin + 40, 32);
    
    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(100, 100, 100);
    doc.text('LAUDO DE VISTORIA TÉCNICA DE ENTRADA', margin + 40, 40);
    
    doc.setFontSize(8);
    doc.setTextColor(150, 150, 150);
    doc.text('Documento gerado digitalmente para fins de comprovação de estado.', margin + 40, 46);

    currentY = 70;
    doc.setTextColor(18, 18, 18);
    doc.setFontSize(14);
    doc.setFont('helvetica', 'bold');
    doc.text('DADOS DO IMÓVEL', margin, currentY);
    
    // Accent Line
    doc.setFillColor(66, 133, 244); // Google Blue
    doc.rect(margin, currentY + 2, 15, 1.5, 'F');
    
    currentY += 15;

    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    
    const fullAddress = `${report.propertyAddress || ''}, ${report.propertyNumber || ''}${report.propertyComplement ? ` - ${report.propertyComplement}` : ''} - ${report.propertyNeighborhood || ''}, ${report.propertyCity || ''} - ${report.propertyState || ''} / CEP: ${report.propertyZip || ''}`;
    
    const infoLines = [
      { label: 'ENDEREÇO:', value: fullAddress.trim().length > 10 ? fullAddress : 'Não informado' },
      { label: 'EMPREENDIMENTO:', value: report.developmentName },
      { label: 'INFORMAÇÕES:', value: report.developmentInfo },
      { label: 'CLIENTE:', value: report.clientName || 'Não informado' },
      { label: 'VISTORIADOR:', value: report.inspectorName || 'Não informado' },
      { label: 'LOCADOR:', value: report.landlordName || 'Não informado' },
      { label: 'LOCATÁRIO:', value: report.tenantName || 'Não informado' }
    ];

    infoLines.forEach(line => {
      if (line.value) {
        ensureSpace(12);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(120, 120, 120);
        doc.text(line.label, margin, currentY);
        
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(40, 40, 40);
        const splitVal = doc.splitTextToSize(line.value, contentWidth - 45);
        doc.text(splitVal, margin + 45, currentY);
        currentY += (splitVal.length * 5) + 3;
      }
    });
    
    let dateStr = 'Não informada';
    try {
      dateStr = format(new Date(report.date), "dd 'de' MMMM 'de' yyyy", { locale: ptBR });
    } catch (e) {
      console.warn('Invalid date format');
    }
    ensureSpace(10);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(120, 120, 120);
    doc.text('DATA DA VISTORIA:', margin, currentY);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(40, 40, 40);
    doc.text(dateStr, margin + 45, currentY);
    currentY += 15;

    doc.setDrawColor(240, 240, 240);
    doc.setLineWidth(0.3);
    doc.line(margin, currentY, pageWidth - margin, currentY);
    currentY += 12;

    // --- 2. Texto Introdutório ---
    console.log('Processing intro text...');
    ensureSpace(45);
    doc.setFontSize(9);
    doc.setFont('helvetica', 'italic');
    doc.setTextColor(100, 100, 100);
    const introText = "Este relatório de vistoria tem o objetivo retratar o estado de conservação e funcionamento do imóvel. A presente vistoria foi realizada por observação estética da construção e acabamentos, retratando em detalhes o estado do imóvel no momento da vistoria, não se atendo a aspectos estruturais de solidez, fundações e vícios ocultos. Caso algo não esteja relatado na forma de texto, mas esteja visível nas fotos que acompanham esta vistoria, as mesmas poderão ser utilizadas para efeitos de comprovação das características e estado de conservação.";
    const splitIntro = doc.splitTextToSize(introText, contentWidth - 10);
    
    // Subtle background for intro
    doc.setFillColor(252, 252, 252);
    doc.roundedRect(margin - 2, currentY - 5, contentWidth + 4, (splitIntro.length * 4.5) + 10, 1, 1, 'F');
    
    doc.text(splitIntro, margin + 3, currentY);
    currentY += (splitIntro.length * 4.5) + 20;

    // --- 3. Ambientes e Itens ---
    console.log('Processing sections and items...');
    for (const section of report.sections) {
      // Ensure space for section header + at least one item title
      ensureSpace(45);
      
      // Section Header - Modern Style
      doc.setFillColor(245, 245, 245);
      doc.rect(margin - 5, currentY - 8, contentWidth + 10, 12, 'F');
      
      doc.setFillColor(18, 18, 18);
      doc.rect(margin - 5, currentY - 8, 2, 12, 'F');
      
      doc.setFontSize(12);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(18, 18, 18);
      doc.text(section.name.toUpperCase(), margin + 5, currentY);
      currentY += 15;

      for (const item of section.items) {
        const splitDesc = doc.splitTextToSize(item.description || 'Sem observações detalhadas.', contentWidth - 10);
        const descHeight = splitDesc.length * 4.5;
        
        // Check if we need a new page for the item
        // Title (8) + Description (descHeight) + Buffer (15)
        ensureSpace(descHeight + 30);

        doc.setFontSize(10);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(18, 18, 18);
        doc.text(item.name, margin, currentY);
        
        // Status Badge - Smaller and cleaner
        const statusText = item.status ? item.status.toUpperCase() : 'PENDENTE';
        const statusColor = item.status === 'Bom' 
          ? [52, 168, 83] 
          : item.status === 'Regular' 
            ? [251, 188, 5] 
            : item.status 
              ? [234, 67, 53] 
              : [140, 140, 140]; // Cinza neutro para pendente/não avaliado
        doc.setFillColor(statusColor[0], statusColor[1], statusColor[2]);
        doc.roundedRect(pageWidth - margin - 22, currentY - 4, 22, 5, 1, 1, 'F');
        doc.setTextColor(255, 255, 255);
        doc.setFontSize(7);
        doc.text(statusText, pageWidth - margin - 11, currentY - 0.5, { align: 'center' });
        
        currentY += 7;
        doc.setTextColor(80, 80, 80);
        doc.setFontSize(9);
        doc.setFont('helvetica', 'normal');
        doc.text(splitDesc, margin + 5, currentY);
        currentY += descHeight + 8;

        if (item.photos.length > 0) {
          const photoWidth = (contentWidth - 8) / 2;
          const photoHeight = photoWidth * 0.75;

          for (let i = 0; i < item.photos.length; i++) {
            const photo = item.photos[i];
            
            // Check space for photo + caption (conservative)
            if (currentY + photoHeight + 15 > pageHeight - 25) {
              doc.addPage();
              currentY = margin + 10;
              doc.setFontSize(7);
              doc.setFont('helvetica', 'italic');
              doc.setTextColor(180, 180, 180);
              doc.text(`Continuação: ${section.name} > ${item.name}`, margin, currentY - 4);
            }

            const xPos = i % 2 === 0 ? margin : margin + photoWidth + 8;
            
            try {
              const compressed = await compressImage(photo.url, 1024, 1024);
              const isPng = compressed.toLowerCase().includes('png') || compressed.startsWith('data:image/png');
              const format = isPng ? 'PNG' : 'JPEG';
              
              // Subtle photo border
              doc.setDrawColor(235, 235, 235);
              doc.setLineWidth(0.1);
              doc.rect(xPos, currentY, photoWidth, photoHeight);
              
              doc.addImage(compressed, format, xPos, currentY, photoWidth, photoHeight, undefined, 'FAST');
              
              if (photo.description) {
                doc.setFontSize(7);
                doc.setFont('helvetica', 'italic');
                doc.setTextColor(130, 130, 130);
                const splitCaption = doc.splitTextToSize(photo.description, photoWidth);
                doc.text(splitCaption, xPos, currentY + photoHeight + 4);
              }
            } catch (e) {
              console.error('Error adding photo', e);
            }

            if (i % 2 !== 0 || i === item.photos.length - 1) {
              currentY += photoHeight + 15;
            }
          }
        }
        
        currentY += 4;
        doc.setDrawColor(245, 245, 245);
        doc.setLineWidth(0.2);
        doc.line(margin, currentY, pageWidth - margin, currentY);
        currentY += 10;
      }
    }

    // --- 4. Inventário de Móveis ---
    if (report.furnitureInventory.length > 0) {
      ensureSpace(30);
      doc.setFontSize(14);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(18, 18, 18);
      doc.text('INVENTÁRIO DE MÓVEIS', margin, currentY);
      currentY += 6;

      autoTable(doc, {
        startY: currentY,
        head: [['Item', 'Descrição', 'Qtd', 'Estado', 'Observações']],
        body: report.furnitureInventory.map((item, index) => [
          index + 1,
          item.description,
          item.quantity,
          item.status,
          item.observations
        ]),
        margin: { left: margin, right: margin },
        styles: { fontSize: 8, cellPadding: 3, font: 'helvetica' },
        headStyles: { fillColor: [18, 18, 18], textColor: [255, 255, 255], fontStyle: 'bold' },
        alternateRowStyles: { fillColor: [250, 250, 250] }
      });

      currentY = (doc as any).lastAutoTable.finalY + 15;
    }

    // --- 5. Comentários Gerais ---
    if (report.generalComments.length > 0) {
      ensureSpace(30);
      doc.setFontSize(14);
      doc.setFont('helvetica', 'bold');
      doc.text('COMENTÁRIOS GERAIS', margin, currentY);
      currentY += 10;

      for (const topic of report.generalComments) {
        ensureSpace(20);
        doc.setFontSize(11);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(18, 18, 18); // <-- Corrigido: volta a cor para preto escuro para cada título
        doc.text(topic.title.toUpperCase(), margin, currentY);
        currentY += 6;

        doc.setFontSize(10);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(80, 80, 80);
        for (const point of topic.points) {
          const splitPoint = doc.splitTextToSize(`• ${point}`, contentWidth - 5);
          ensureSpace(splitPoint.length * 5);
          doc.text(splitPoint, margin + 2, currentY);
          currentY += (splitPoint.length * 5);
        }
        currentY += 8;
      }
    }

    // --- 6. Características da Vistoria ---
    ensureSpace(40);
    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(18, 18, 18);
    doc.text('CARACTERÍSTICAS DA VISTORIA DE ENTRADA', margin, currentY);
    currentY += 8;

    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(80, 80, 80);
    const charText = "No laudo relatado acima, retrata fielmente o estado do imóvel no momento da vistoria. As fotos poderão ser utilizadas como forma de comprovação do estado autêntico do imóvel, se caso a vistoria em forma de texto não o relate.";
    const splitChar = doc.splitTextToSize(charText, contentWidth);
    doc.text(splitChar, margin, currentY);
    currentY += (splitChar.length * 5) + 5;
    
    doc.setFont('helvetica', 'bold');
    doc.text('Obs.: Caso não tenha recebido as fotos, solicite-as através do e-mail oficial.', margin, currentY);
    currentY += 15;

    // --- 7. Estado de Conservação ---
    ensureSpace(50);
    doc.setFontSize(12);
    doc.setFont('helvetica', 'bold');
    doc.text('ESTADO DE CONSERVAÇÃO GERAL', margin, currentY);
    currentY += 8;

    doc.setFillColor(245, 245, 245);
    doc.roundedRect(margin - 2, currentY - 5, contentWidth + 4, 10, 1, 1, 'F');
    doc.setFontSize(11);
    doc.text(`ESTADO ATUAL: ${report.overallConservationState.toUpperCase()}`, margin + 2, currentY + 1.5);
    currentY += 12;

    doc.setFontSize(8);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(120, 120, 120);
    const criteria = [
      "• Novo estado: primeiro uso",
      "• Ótimo estado: semi-novo, sem avarias.",
      "• Bom estado: com uso, podendo conter: leves manchas, riscos, trincas, desgaste e furos.",
      "• Estado regular: relevantes, podendo conter: gotejamento, trincas, manchas e desgastes em grandes proporções.",
      "• Estado ruim: danos graves, podendo conter: infiltração, rachaduras, danificações, pragas e vazamento."
    ];

    criteria.forEach(line => {
      doc.text(line, margin, currentY);
      currentY += 4.5;
    });
    currentY += 12;

    // --- 8. Texto de Contestações ---
    ensureSpace(25);
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(18, 18, 18);
    const contestText = `Após a data da entrega das chaves, as partes têm o prazo de ${report.contestationDays} dias corridos para fazer contestação.`;
    const splitContest = doc.splitTextToSize(contestText, contentWidth);
    doc.text(splitContest, margin, currentY);
    currentY += (splitContest.length * 5) + 20;

    // --- 9. Assinaturas ---
    ensureSpace(80);
    const sigWidth = (contentWidth - 20) / 2;
    
    const drawSig = (label: string, name: string, x: number, y: number) => {
      doc.setFontSize(9);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(120, 120, 120);
      doc.text(label, x, y);
      
      doc.setDrawColor(200, 200, 200);
      doc.setLineWidth(0.2);
      doc.line(x, y + 12, x + sigWidth, y + 12);
      
      doc.setFontSize(8);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(40, 40, 40);
      doc.text(name || 'Assinatura', x + (sigWidth / 2), y + 17, { align: 'center' });
    };

    drawSig('LOCADOR:', report.landlordName, margin, currentY);
    drawSig('LOCATÁRIO:', report.tenantName, margin + sigWidth + 20, currentY);
    currentY += 30;

    ensureSpace(40);
    doc.setFontSize(9);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(120, 120, 120);
    doc.text('TESTEMUNHAS:', margin, currentY);
    currentY += 12;

    report.witnesses.forEach((w, i) => {
      const x = i === 0 ? margin : margin + sigWidth + 20;
      doc.setDrawColor(200, 200, 200);
      doc.setLineWidth(0.2);
      doc.line(x, currentY, x + sigWidth, currentY);
      
      doc.setFontSize(7);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(80, 80, 80);
      doc.text(`Nome: ${w.name || '____________________'}`, x, currentY + 4);
      doc.text(`CPF/RG: ${w.cpf || '__________'} / ${w.rg || '__________'}`, x, currentY + 8);
      
      if (i === 1 || i === report.witnesses.length - 1) {
        currentY += 15;
      }
    });

    // Page Numbers
    const pageCount = (doc as any).internal.getNumberOfPages();
    for (let i = 1; i <= pageCount; i++) {
      doc.setPage(i);
      doc.setFontSize(8);
      doc.setTextColor(150, 150, 150);
      doc.text(`Página ${i} de ${pageCount} | ${report.companyName || 'Vistoria Pro'} - Laudo de Vistoria`, pageWidth / 2, pageHeight - 10, { align: 'center' });
    }

    // Retorna o Blob do PDF em vez de forçar o download direto
    return doc.output('blob');
  } catch (error) {
    console.error('Fatal error during PDF generation:', error);
    throw error;
  }
};

const drawFallbackLogo = (doc: jsPDF, x: number, y: number) => {
  doc.setDrawColor(255, 255, 255);
  doc.setLineWidth(1.5);
  doc.line(x + 5, y - 10, x + 15, y + 10); // Left leg
  doc.line(x + 15, y + 10, x + 25, y + 10); // Bottom bar
  doc.line(x + 15, y + 10, x + 22, y - 5); // Right inner leg
};

