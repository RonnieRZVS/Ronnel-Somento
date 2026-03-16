import React, { useState, useRef } from 'react';
import decode from 'heic-decode';
import * as UTIF from 'utif';
import { ICONS, COLORS } from '../constants';

declare const PDFLib: any;
declare const mammoth: any;

interface FileSwitchProps {
  onBack: () => void;
  onToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

interface QueuedFile {
  id: string;
  file: File;
  type: 'image' | 'docx' | 'text' | 'heic' | 'tiff';
}

const PAGE_SIZES = {
  a4: { width: 595.28, height: 841.89, label: 'A4 Standard' },
  letter: { width: 612, height: 792, label: 'US Letter' },
  legal: { width: 612, height: 1008, label: 'US Legal' },
  original: { width: 0, height: 0, label: 'Match Original (Images)' },
};

const FileSwitch: React.FC<FileSwitchProps> = ({ onBack, onToast }) => {
  const [queue, setQueue] = useState<QueuedFile[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [lastSelectedId, setLastSelectedId] = useState<string | null>(null);
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [targetSize, setTargetSize] = useState<keyof typeof PAGE_SIZES>('a4');
  const [isDragging, setIsDragging] = useState(false);
  const [progress, setProgress] = useState<{ current: number; total: number; message: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      const selected = Array.from(e.target.files) as File[];
      addFilesToQueue(selected);
    }
  };

  const addFilesToQueue = (files: File[]) => {
    const newItems: QueuedFile[] = files.map(file => {
      const fileName = file.name.toLowerCase();
      let type: QueuedFile['type'] = 'text';
      
      if (file.type.startsWith('image/')) {
        if (file.type === 'image/heic' || file.type === 'image/heif' || fileName.endsWith('.heic') || fileName.endsWith('.heif')) {
          type = 'heic';
        } else if (file.type === 'image/tiff' || fileName.endsWith('.tif') || fileName.endsWith('.tiff')) {
          type = 'tiff';
        } else {
          type = 'image';
        }
      } else if (fileName.endsWith('.heic') || fileName.endsWith('.heif')) {
        type = 'heic';
      } else if (fileName.endsWith('.tif') || fileName.endsWith('.tiff')) {
        type = 'tiff';
      } else if (fileName.endsWith('.docx')) {
        type = 'docx';
      } else if (fileName.endsWith('.txt')) {
        type = 'text';
      }
      
      return {
        id: Math.random().toString(36).substr(2, 9),
        file,
        type
      };
    });
    setQueue(prev => [...prev, ...newItems]);
    onToast(`Added ${newItems.length} files to switch queue.`, "info");
  };

  const processQueue = async () => {
    if (queue.length === 0) return;
    setIsProcessing(true);

    try {
      for (let i = 0; i < queue.length; i++) {
        const item = queue[i];
        setProgress({ current: i + 1, total: queue.length, message: `Switching: ${item.file.name}` });

        const pdfDoc = await PDFLib.PDFDocument.create();
        const font = await pdfDoc.embedFont(PDFLib.StandardFonts.Helvetica);
        
        if (item.type === 'image' || item.type === 'heic' || item.type === 'tiff') {
          let arrayBuffer: ArrayBuffer;
          let mimeType = item.file.type;

          if (item.type === 'heic') {
            try {
              onToast(`Decoding HEIC: ${item.file.name}...`, "info");
              const arrayBufferRaw = await item.file.arrayBuffer();
              // Ensure we pass a Uint8Array to the decoder to avoid internal spread issues
              const { width, height, data } = await decode({ buffer: new Uint8Array(arrayBufferRaw) });
              
              const canvas = document.createElement('canvas');
              canvas.width = width;
              canvas.height = height;
              const ctx = canvas.getContext('2d');
              if (!ctx) throw new Error("Canvas context failed");
              
              // Use createImageData + set for maximum compatibility and to avoid potential spread issues in ImageData constructor
              const imageData = ctx.createImageData(width, height);
              imageData.data.set(new Uint8ClampedArray(data));
              ctx.putImageData(imageData, 0, 0);
              
              const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.8));
              if (!blob) throw new Error("Canvas toBlob failed");
              
              arrayBuffer = await blob.arrayBuffer();
              mimeType = 'image/jpeg';
            } catch (heicErr: any) {
              console.error("HEIC Decoding Error:", heicErr);
              onToast(`HEIC decoding failed for ${item.file.name}.`, "error");
              continue;
            }
          } else if (item.type === 'tiff') {
            try {
              onToast(`Decoding TIFF: ${item.file.name}...`, "info");

              const arrayBufferRaw = await item.file.arrayBuffer();

              // Decode TIFF structure
              const ifds = UTIF.decode(arrayBufferRaw);
              if (!ifds || ifds.length === 0) {
                throw new Error("Invalid or empty TIFF file");
              }

              // IMPORTANT: fully decode image data (handles CMYK, 16bit, multipage)
              UTIF.decodeImage(arrayBufferRaw, ifds[0]);

              // Use first frame (single page TIFF expected)
              const ifd = ifds[0];

              const width = ifd.width;
              const height = ifd.height;

              if (!width || !height) {
                throw new Error("Invalid TIFF dimensions");
              }

              // Convert to RGBA safely
              const rgba = UTIF.toRGBA8(ifd);

              const canvas = document.createElement('canvas');
              canvas.width = width;
              canvas.height = height;

              const ctx = canvas.getContext('2d');
              if (!ctx) throw new Error("Canvas context failed");

              // Direct ImageData creation (prevents black output)
              const imageData = new ImageData(
                new Uint8ClampedArray(rgba),
                width,
                height
              );

              // Ensure alpha channel is visible (some TIFFs output 0 alpha)
              for (let i = 3; i < imageData.data.length; i += 4) {
                if (imageData.data[i] === 0) imageData.data[i] = 255;
              }

              ctx.putImageData(imageData, 0, 0);

              // Export as PNG for PDF embedding
              const blob = await new Promise<Blob | null>(resolve =>
                canvas.toBlob(resolve, 'image/png')
              );

              if (!blob) throw new Error("Canvas toBlob failed");

              arrayBuffer = await blob.arrayBuffer();
              mimeType = 'image/png';
            } catch (tiffErr: any) {
              console.error("TIFF Decoding Error:", tiffErr);
              onToast(`TIFF decoding failed for ${item.file.name}.`, "error");
              continue;
            }
          } else {
            arrayBuffer = await item.file.arrayBuffer();
          }

          let image;
          if (mimeType === 'image/jpeg' || mimeType === 'image/jpg') {
            image = await pdfDoc.embedJpg(arrayBuffer);
          } else {
            image = await pdfDoc.embedPng(arrayBuffer);
          }

          const { width: imgW, height: imgH } = image.size();
          let pageW = PAGE_SIZES[targetSize].width;
          let pageH = PAGE_SIZES[targetSize].height;

          if (targetSize === 'original' || pageW === 0) {
            pageW = imgW;
            pageH = imgH;
          }

          const page = pdfDoc.addPage([pageW, pageH]);
          const scale = Math.min(pageW / imgW, pageH / imgH);
          const drawW = imgW * scale;
          const drawH = imgH * scale;
          const x = (pageW - drawW) / 2;
          const y = (pageH - drawH) / 2;

          page.drawImage(image, { x, y, width: drawW, height: drawH });
        } else if (item.type === 'docx') {
          const arrayBuffer = await item.file.arrayBuffer();
          const result = await mammoth.extractRawText({ arrayBuffer });
          const text = result.value;
          await drawLongText(pdfDoc, text, font);
        } else {
          const text = await item.file.text();
          await drawLongText(pdfDoc, text, font);
        }

        const pdfBytes = await pdfDoc.save();
        const blob = new Blob([pdfBytes], { type: 'application/pdf' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        const fileNameBase = item.file.name.replace(/\.[^/.]+$/, "");
        link.download = `${fileNameBase}_switched.pdf`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
      }

      onToast("All files switched successfully!", "success");
      setQueue([]);
    } catch (err) {
      console.error(err);
      onToast("Switching failed. Check file formats.", "error");
    } finally {
      setIsProcessing(false);
      setProgress(null);
    }
  };

  const drawLongText = async (pdfDoc: any, text: string, font: any) => {
    // Sanitize text: Normalize newlines and replace common smart quotes that cause WinAnsi errors
    const sanitizedText = text
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .replace(/[\u201C\u201D]/g, '"') // Smart double quotes
      .replace(/[\u2018\u2019]/g, "'"); // Smart single quotes

    const pageW = PAGE_SIZES[targetSize].width || 595.28;
    const pageH = PAGE_SIZES[targetSize].height || 841.89;
    const margin = 50;
    const fontSize = 10;
    const lineHeight = 12;
    const maxWidth = pageW - margin * 2;

    const lines = sanitizedText.split('\n');
    let currentPage = pdfDoc.addPage([pageW, pageH]);
    let currentY = pageH - margin;

    for (const line of lines) {
      const words = line.split(' ');
      let currentLine = "";

      for (const word of words) {
        const testLine = currentLine + word + " ";
        const width = font.widthOfTextAtSize(testLine, fontSize);

        if (width > maxWidth) {
          if (currentY < margin + lineHeight) {
            currentPage = pdfDoc.addPage([pageW, pageH]);
            currentY = pageH - margin;
          }
          currentPage.drawText(currentLine, { x: margin, y: currentY, size: fontSize, font });
          currentY -= lineHeight;
          currentLine = word + " ";
        } else {
          currentLine = testLine;
        }
      }

      if (currentY < margin + lineHeight) {
        currentPage = pdfDoc.addPage([pageW, pageH]);
        currentY = pageH - margin;
      }
      currentPage.drawText(currentLine, { x: margin, y: currentY, size: fontSize, font });
      currentY -= lineHeight;
    }
  };

  const removeFromQueue = (id: string) => {
    setQueue(prev => prev.filter(q => q.id !== id));
    setSelectedIds(prev => {
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  };

  // --- Selection Logic ---
  const handleItemClick = (e: React.MouseEvent, id: string, index: number) => {
    if (e.ctrlKey || e.metaKey) {
      const next = new Set(selectedIds);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      setSelectedIds(next);
      setLastSelectedId(id);
    } else if (e.shiftKey && lastSelectedId) {
      const startIdx = queue.findIndex(q => q.id === lastSelectedId);
      if (startIdx !== -1) {
        const low = Math.min(startIdx, index);
        const high = Math.max(startIdx, index);
        const next = new Set<string>();
        for (let i = low; i <= high; i++) next.add(queue[i].id);
        setSelectedIds(next);
      }
    } else {
      setSelectedIds(new Set([id]));
      setLastSelectedId(id);
    }
  };

  // --- Reordering Logic ---
  const moveSelected = (direction: 'up' | 'down') => {
    if (selectedIds.size === 0) return;
    const nextQueue = [...queue];
    if (direction === 'up') {
      for (let i = 1; i < nextQueue.length; i++) {
        if (selectedIds.has(nextQueue[i].id) && !selectedIds.has(nextQueue[i - 1].id)) {
          [nextQueue[i], nextQueue[i - 1]] = [nextQueue[i - 1], nextQueue[i]];
        }
      }
    } else {
      for (let i = nextQueue.length - 2; i >= 0; i--) {
        if (selectedIds.has(nextQueue[i].id) && !selectedIds.has(nextQueue[i + 1].id)) {
          [nextQueue[i], nextQueue[i + 1]] = [nextQueue[i + 1], nextQueue[i]];
        }
      }
    }
    setQueue(nextQueue);
  };

  const moveToLimit = (limit: 'start' | 'end') => {
    if (selectedIds.size === 0) return;
    const selected = queue.filter(q => selectedIds.has(q.id));
    const unselected = queue.filter(q => !selectedIds.has(q.id));
    setQueue(limit === 'start' ? [...selected, ...unselected] : [...unselected, ...selected]);
  };

  const deleteSelected = () => {
    setQueue(prev => prev.filter(q => !selectedIds.has(q.id)));
    setSelectedIds(new Set());
    onToast("Selected files removed from queue.", "info");
  };

  // --- Drag and Drop ---
  const handleDragStart = (e: React.DragEvent, index: number) => {
    setDraggedIndex(index);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('application/x-woobie-file', index.toString());
    if (!selectedIds.has(queue[index].id)) {
      setSelectedIds(new Set([queue[index].id]));
      setLastSelectedId(queue[index].id);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (e.dataTransfer.types.includes('application/x-woobie-file')) {
      e.dataTransfer.dropEffect = 'move';
    }
  };

  const handleItemDrop = (e: React.DragEvent, targetIndex: number) => {
    e.preventDefault();
    const sourceIndexStr = e.dataTransfer.getData('application/x-woobie-file');
    if (!sourceIndexStr) return;
    const sourceIndex = parseInt(sourceIndexStr, 10);
    if (isNaN(sourceIndex)) return;

    const movingIds = new Set(selectedIds);
    movingIds.add(queue[sourceIndex].id);
    
    if (movingIds.has(queue[targetIndex].id)) return;

    const toMove = queue.filter(q => movingIds.has(q.id));
    const remaining = queue.filter(q => !movingIds.has(q.id));
    
    let insertIndex = remaining.findIndex(q => q.id === queue[targetIndex].id);
    if (sourceIndex < targetIndex) insertIndex += 1;

    const nextQueue = [...remaining];
    nextQueue.splice(insertIndex, 0, ...toMove);
    setQueue(nextQueue);
    setDraggedIndex(null);
  };

  const sortQueue = (criteria: 'name-asc' | 'name-desc' | 'date-new' | 'date-old' | 'type') => {
    const nextQueue = [...queue];
    switch (criteria) {
      case 'name-asc':
        nextQueue.sort((a, b) => a.file.name.localeCompare(b.file.name));
        break;
      case 'name-desc':
        nextQueue.sort((a, b) => b.file.name.localeCompare(a.file.name));
        break;
      case 'date-new':
        nextQueue.sort((a, b) => b.file.lastModified - a.file.lastModified);
        break;
      case 'date-old':
        nextQueue.sort((a, b) => a.file.lastModified - b.file.lastModified);
        break;
      case 'type':
        nextQueue.sort((a, b) => a.type.localeCompare(b.type));
        break;
    }
    setQueue(nextQueue);
    onToast(`Queue sorted by ${criteria.replace('-', ' ')}`, "info");
  };

  return (
    <div className="w-full max-w-6xl animate-fade-in flex flex-col gap-10" onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }} onDragLeave={() => setIsDragging(false)} onDrop={(e) => { e.preventDefault(); setIsDragging(false); addFilesToQueue(Array.from(e.dataTransfer.files) as File[]); }}>
      
      {isProcessing && progress && (
        <div className="fixed inset-0 z-[100] bg-white/70 dark:bg-black/80 backdrop-blur-2xl flex flex-col items-center justify-center p-8 transition-all">
           <div className="w-full max-w-md bg-white dark:bg-gray-800 p-10 rounded-[50px] shadow-2xl border border-gray-100 dark:border-gray-700 text-center animate-bounce-in">
              <div className="w-20 h-20 border-8 border-t-transparent rounded-full animate-spin mx-auto mb-8 border-indigo-600"></div>
              <h3 className="text-2xl font-black mb-2 text-gray-900 dark:text-white tracking-tight">Switching Formats</h3>
              <p className="text-[10px] text-gray-500 dark:text-gray-400 mb-8 font-black uppercase tracking-[0.3em] leading-tight">{progress.message}</p>
              <div className="w-full h-4 bg-gray-100 dark:bg-gray-700 rounded-full overflow-hidden mb-4 border dark:border-gray-600 shadow-inner p-1">
                <div className="h-full rounded-full transition-all duration-300 ease-out bg-indigo-600" style={{ width: `${(progress.current / progress.total) * 100}%` }}></div>
              </div>
           </div>
        </div>
      )}

      <div className="flex flex-col md:flex-row items-center justify-between gap-6">
        <button onClick={onBack} className="flex items-center gap-3 text-[10px] font-black uppercase tracking-[0.3em] hover:opacity-70 transition-all text-gray-500 dark:text-gray-300">
          <ICONS.ChevronLeft className="w-5 h-5" /> Back to Hangar
        </button>
        <div className="text-center md:text-right">
          <h2 className="text-4xl font-brand font-bold italic tracking-tighter text-indigo-600 dark:text-indigo-400">woobie <span className="uppercase text-gray-400 dark:text-gray-300 not-italic font-black text-xs tracking-[0.4em] ml-2">Switch</span></h2>
          <p className="text-[10px] text-gray-400 dark:text-gray-500 font-black uppercase tracking-[0.2em] opacity-80 mt-1">High-Fidelity Individual Conversion</p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
        <div className="lg:col-span-7">
           <div 
             className={`h-full min-h-[500px] fluent-glass p-16 rounded-[60px] border-4 border-dashed transition-all flex flex-col items-center justify-center text-center group cursor-pointer relative overflow-hidden ${
               isDragging ? 'bg-indigo-50/50 dark:bg-indigo-900/10 scale-[1.01] border-indigo-500' : 'border-gray-200 dark:border-gray-700 bg-white/10 dark:bg-gray-800/40'
             }`}
             onClick={() => fileInputRef.current?.click()}
           >
             <div className="absolute inset-0 opacity-[0.03] dark:opacity-[0.1] pointer-events-none text-gray-900 dark:text-white">
                <ICONS.Switch className="w-full h-full scale-150 -rotate-12" />
             </div>
             <div className="w-32 h-32 bg-white dark:bg-gray-700 rounded-[45px] shadow-2xl flex items-center justify-center mb-10 transition-all group-hover:scale-110 group-hover:-rotate-6 border border-gray-100 dark:border-gray-600 text-indigo-600 dark:text-indigo-400">
               <ICONS.Switch className="w-16 h-16" />
             </div>
             <h3 className="text-4xl font-black mb-4 text-gray-900 dark:text-white tracking-tight">Convert to PDF</h3>
             <p className="text-gray-600 dark:text-gray-300 max-w-sm mx-auto mb-10 font-bold text-sm leading-relaxed">
               Drop JPG, PNG, HEIC, TIFF, DOCX, or TXT. Each file will be converted and downloaded as its own high-quality PDF.
             </p>
             <input type="file" multiple ref={fileInputRef} onChange={handleFileChange} className="hidden" accept=".jpg,.jpeg,.png,.heic,.heif,.tif,.tiff,.docx,.txt" />
             <button className="text-white px-20 py-6 rounded-[30px] font-black text-xl shadow-2xl transition-all active:scale-95 flex items-center gap-4 hover:brightness-110 bg-indigo-600">
                Upload Files <ICONS.ArrowRight className="w-6 h-6" />
             </button>
           </div>
        </div>

        <div className="lg:col-span-5 flex flex-col gap-8">
           <div className="fluent-glass p-10 rounded-[60px] shadow-2xl bg-white/40 dark:bg-gray-800/80 border border-gray-100 dark:border-gray-700 flex flex-col">
              <div className="mb-8">
                 <h4 className="font-black text-2xl mb-2 text-gray-900 dark:text-white tracking-tight">Switch Config</h4>
                 <p className="text-[10px] font-black text-gray-500 dark:text-gray-400 uppercase tracking-widest">Target Dimensions Per File</p>
              </div>
              
              <div className="grid grid-cols-2 gap-3 mb-10">
                {(Object.keys(PAGE_SIZES) as Array<keyof typeof PAGE_SIZES>).map(key => (
                  <button 
                    key={key}
                    onClick={() => setTargetSize(key)}
                    className={`px-4 py-4 rounded-3xl border-2 font-bold text-xs transition-all ${
                      targetSize === key 
                      ? 'border-indigo-600 bg-indigo-50 dark:bg-indigo-900/20 text-indigo-700 dark:text-indigo-400' 
                      : 'border-gray-100 dark:border-gray-700 text-gray-600 dark:text-gray-400 hover:border-gray-200'
                    }`}
                  >
                    {PAGE_SIZES[key].label}
                  </button>
                ))}
              </div>

              <button 
                onClick={processQueue}
                disabled={queue.length === 0 || isProcessing}
                className="w-full text-white py-8 rounded-[40px] font-black text-xl shadow-2xl disabled:opacity-30 transition-all flex items-center justify-center gap-6 active:scale-[0.98] hover:brightness-110 bg-indigo-600"
              >
                {isProcessing ? "Processing..." : "Switch to PDF"} <ICONS.Save className="w-6 h-6" />
              </button>
           </div>
           
           {queue.length > 0 && (
              <div className="fluent-glass p-8 rounded-[40px] shadow-lg bg-white/40 dark:bg-gray-800/60 animate-fade-in border border-gray-100 dark:border-gray-700">
                <div className="flex items-center justify-between mb-6">
                   <div className="flex flex-col">
                      <span className="text-[10px] font-black uppercase text-gray-400 dark:text-gray-500 tracking-widest">Switching Queue</span>
                      <span className="text-xl font-black text-gray-900 dark:text-white leading-none">{queue.length} Files</span>
                   </div>
                   <div className="flex items-center gap-2">
                      <button 
                        onClick={() => {
                          if (selectedIds.size === queue.length) setSelectedIds(new Set());
                          else setSelectedIds(new Set(queue.map(q => q.id)));
                        }}
                        className="px-3 py-2 bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 text-[10px] font-black uppercase rounded-xl hover:bg-gray-200 transition-colors mr-2"
                      >
                        {selectedIds.size === queue.length ? 'Deselect All' : 'Select All'}
                      </button>
                      <div className="flex items-center gap-1 bg-gray-100 dark:bg-gray-700 p-1 rounded-xl mr-2">
                        <button onClick={() => sortQueue('name-asc')} className="p-1.5 hover:bg-white dark:hover:bg-gray-600 rounded-lg text-gray-600 dark:text-gray-300" title="Sort A-Z"><ICONS.ArrowRight className="w-3 h-3 rotate-90" /></button>
                        <button onClick={() => sortQueue('date-new')} className="p-1.5 hover:bg-white dark:hover:bg-gray-600 rounded-lg text-gray-600 dark:text-gray-300" title="Sort Newest"><ICONS.Info className="w-3 h-3" /></button>
                        <button onClick={() => sortQueue('type')} className="p-1.5 hover:bg-white dark:hover:bg-gray-600 rounded-lg text-gray-600 dark:text-gray-300" title="Sort by Type"><ICONS.Switch className="w-3 h-3" /></button>
                      </div>
                      {selectedIds.size > 0 && (
                        <div className="flex items-center gap-1 bg-indigo-50 dark:bg-indigo-900/20 p-1 rounded-xl border border-indigo-100 dark:border-indigo-800 mr-2">
                          <button onClick={() => moveToLimit('start')} className="p-1.5 hover:bg-indigo-100 dark:hover:bg-indigo-800 rounded-lg text-indigo-600 dark:text-indigo-400" title="Move to Start"><ICONS.ChevronLeft className="w-4 h-4 rotate-90" /></button>
                          <button onClick={() => moveSelected('up')} className="p-1.5 hover:bg-indigo-100 dark:hover:bg-indigo-800 rounded-lg text-indigo-600 dark:text-indigo-400" title="Move Up"><ICONS.ChevronLeft className="w-4 h-4 rotate-90" /></button>
                          <button onClick={() => moveSelected('down')} className="p-1.5 hover:bg-indigo-100 dark:hover:bg-indigo-800 rounded-lg text-indigo-600 dark:text-indigo-400" title="Move Down"><ICONS.ChevronLeft className="w-4 h-4 -rotate-90" /></button>
                          <button onClick={() => moveToLimit('end')} className="p-1.5 hover:bg-indigo-100 dark:hover:bg-indigo-800 rounded-lg text-indigo-600 dark:text-indigo-400" title="Move to End"><ICONS.ChevronLeft className="w-4 h-4 -rotate-90" /></button>
                          <div className="w-[1px] h-4 bg-indigo-200 dark:bg-indigo-800 mx-1"></div>
                          <button onClick={deleteSelected} className="p-1.5 hover:bg-red-100 dark:hover:bg-red-900/40 rounded-lg text-red-500" title="Delete Selected"><ICONS.Trash className="w-4 h-4" /></button>
                        </div>
                      )}
                      <button onClick={() => { setQueue([]); setSelectedIds(new Set()); }} className="px-4 py-2 bg-indigo-50 dark:bg-indigo-900/20 text-indigo-600 dark:text-indigo-400 text-[10px] font-black uppercase rounded-xl hover:bg-indigo-100 transition-colors">Clear</button>
                   </div>
                </div>
                <div className="flex flex-col gap-2 max-h-96 overflow-y-auto custom-scrollbar p-1">
                  {queue.map((item, index) => (
                    <div 
                      key={item.id} 
                      draggable={true}
                      onDragStart={(e) => handleDragStart(e, index)}
                      onDragOver={handleDragOver}
                      onDrop={(e) => handleItemDrop(e, index)}
                      onClick={(e) => handleItemClick(e, item.id, index)}
                      className={`p-3 rounded-2xl text-[10px] font-black border transition-all cursor-pointer flex items-center justify-between group ${
                        selectedIds.has(item.id) 
                        ? 'bg-indigo-50 dark:bg-indigo-900/30 border-indigo-200 dark:border-indigo-700 text-indigo-900 dark:text-indigo-100' 
                        : 'bg-white dark:bg-gray-700 border-gray-100 dark:border-gray-600 text-gray-800 dark:text-white shadow-sm hover:border-indigo-300'
                      } ${draggedIndex === index ? 'opacity-30 scale-95' : ''}`}
                    >
                      <div className="flex items-center gap-3 truncate">
                        <div className={`w-2 h-2 rounded-full ${item.type === 'image' || item.type === 'heic' || item.type === 'tiff' ? 'bg-blue-400' : item.type === 'docx' ? 'bg-indigo-600' : 'bg-gray-400'}`}></div> 
                        <span className="truncate">{item.file.name}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className="text-[8px] opacity-40 font-bold uppercase">{index + 1}</span>
                        <button onClick={(e) => { e.stopPropagation(); removeFromQueue(item.id); }} className="opacity-0 group-hover:opacity-100 transition-opacity text-red-500 hover:scale-110">
                          <ICONS.Trash className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
           )}
        </div>
      </div>
    </div>
  );
};

export default FileSwitch;