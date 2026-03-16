import { createWorker } from 'tesseract.js';

declare const pdfjsLib: any;

export const extractTextFromPDF = async (
  file: File, 
  onProgress: (msg: string) => void
): Promise<string> => {
  if (typeof pdfjsLib === 'undefined') {
    throw new Error('pdfjsLib not loaded');
  }

  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer.slice(0) }).promise;
  let fullText = "";
  
  const worker = await createWorker('eng');

  for (let i = 1; i <= pdf.numPages; i++) {
    onProgress(`Scanning Page ${i}/${pdf.numPages}: ${file.name}`);
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();
    const pageText = content.items.map((item: any) => item.str).join(" ");
    
    // If page text is very short, it might be an image-only PDF, use OCR
    if (pageText.trim().length < 50) {
      const viewport = page.getViewport({ scale: 2.0 });
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d');
      canvas.height = viewport.height;
      canvas.width = viewport.width;
      await page.render({ canvasContext: context!, viewport }).promise;
      
      const { data: { text } } = await worker.recognize(canvas);
      fullText += `[PAGE ${i}]\n${text}\n`;
    } else {
      fullText += `[PAGE ${i}]\n${pageText}\n`;
    }
  }
  
  await worker.terminate();
  return fullText;
};
