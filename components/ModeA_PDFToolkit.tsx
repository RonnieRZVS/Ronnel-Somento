import React, { useState, useRef, useEffect, useCallback } from 'react';
import { ICONS, COLORS } from '../constants';
import { PDFPageMeta } from '../types';
import { PDFDocument, degrees } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';

// Setup PDF.js worker
pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${pdfjsLib.version}/pdf.worker.min.js`;

interface PDFToolkitProps {
  onBack: () => void;
  onToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

interface SourceFile {
  id: string;
  name: string;
  arrayBuffer: ArrayBuffer;
}

type PageSizeMode = 'original' | 'a4' | 'letter' | 'legal' | 'custom';
type SplitMode = 'off' | 'range' | 'every_n';

const PAGE_SIZES = {
  a4: { width: 595.28, height: 841.89, label: 'A4' },
  letter: { width: 612, height: 792, label: 'Letter' },
  legal: { width: 612, height: 1008, label: 'Legal' },
};

const PDFToolkit: React.FC<PDFToolkitProps> = ({ onBack, onToast }) => {
  // --- State ---
  const [sourceFiles, setSourceFiles] = useState<SourceFile[]>([]);
  const [pages, setPages] = useState<PDFPageMeta[]>([]);
  const [selectedPageIds, setSelectedPageIds] = useState<Set<string>>(new Set());
  const [lastSelectedId, setLastSelectedId] = useState<string | null>(null);
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  
  // Processing State
  const [isProcessing, setIsProcessing] = useState(false);
  const [loadingMsg, setLoadingMsg] = useState<string>('');
  const [progress, setProgress] = useState(0); // 0-100

  // Settings
  const [targetScale, setTargetScale] = useState(1.0); // Default 1.0 (Direct Copy Safe Mode)
  const [pageSizeMode, setPageSizeMode] = useState<PageSizeMode>('original'); // Default Original (Direct Copy Safe Mode)
  const [customDims, setCustomDims] = useState({ width: 612, height: 792 });
  const [scrubMetadata, setScrubMetadata] = useState(true);
  const [splitMode, setSplitMode] = useState<SplitMode>('off');
  const [splitRange, setSplitRange] = useState('');
  const [splitEveryN, setSplitEveryN] = useState(1);
  const [outputFilename, setOutputFilename] = useState('');

  // UI State
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // --- Initialization ---
  useEffect(() => {
    // Worker is already set up at module level
  }, []);

  // --- Helpers ---
  // Improved ID generation to ensure uniqueness and prevent collision-based double actions
  const generateId = () => `${Math.random().toString(36).substr(2, 9)}-${Date.now()}`;

  // --- File Ingestion ---
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement> | DragEvent) => {
    let files: File[] = [];
    if ('dataTransfer' in e) {
      files = Array.from((e as DragEvent).dataTransfer?.files || []);
    } else {
      files = Array.from((e as React.ChangeEvent<HTMLInputElement>).target.files || []);
    }

    if (files.length === 0) return;

    setIsProcessing(true);
    setLoadingMsg('Ingesting Documents...');
    setProgress(0);

    const newSourceFiles: SourceFile[] = [];
    const newPages: PDFPageMeta[] = [];

    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        setLoadingMsg(`Processing ${file.name} (${i + 1}/${files.length})`);
        
        if (file.type !== 'application/pdf') {
          onToast(`Skipped non-PDF: ${file.name}`, 'error');
          continue;
        }

        const arrayBuffer = await file.arrayBuffer();
        const fileId = generateId();
        
        // Store Source
        newSourceFiles.push({
          id: fileId,
          name: file.name,
          arrayBuffer
        });

        // Generate Pages & Thumbnails
        const pdf = await pdfjsLib.getDocument({ data: arrayBuffer.slice(0) }).promise;
        
        for (let j = 1; j <= pdf.numPages; j++) {
          const page = await pdf.getPage(j);
          // UPGRADED: Use scale 0.3 to save memory on 600+ page documents
          const viewport = page.getViewport({ scale: 0.3 }); 
          const canvas = document.createElement('canvas');
          const context = canvas.getContext('2d');
          canvas.height = viewport.height;
          canvas.width = viewport.width;

          await page.render({ canvasContext: context!, viewport }).promise;
          // UPGRADED: Use JPEG quality 0.6 for memory efficiency
          const thumbnailUrl = canvas.toDataURL('image/jpeg', 0.6);

          newPages.push({
            id: generateId(), // Unique ID for every page
            sourceFileId: fileId,
            sourcePageIndex: j - 1, // 0-indexed for pdf-lib
            rotation: 0,
            isDeleted: false,
            thumbnailUrl
          });

          // CRITICAL: Free PDF.js page memory to prevent browser crash on 600+ pages
          page.cleanup();

          // Free canvas memory immediately
          canvas.width = 0;
          canvas.height = 0;

          // Yield to main thread every 10 pages to prevent UI freeze
          if (j % 10 === 0) {
            setProgress(Math.round(((i + (j / pdf.numPages)) / files.length) * 100));
            await new Promise(resolve => setTimeout(resolve, 0));
          }
        }
        
        try {
          await pdf.destroy();
        } catch (e) {
          console.warn("PDF destroy error", e);
        }

        setProgress(Math.round(((i + 1) / files.length) * 100));
      }

      setSourceFiles(prev => [...prev, ...newSourceFiles]);
      setPages(prev => [...prev, ...newPages]);
      onToast(`Imported ${newSourceFiles.length} documents successfully.`, 'success');
      
    } catch (error) {
      console.error(error);
      onToast('Failed to process documents.', 'error');
    } finally {
      setIsProcessing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // --- Page Operations ---
  
  // Selection Logic with Shift+Click Support
  const handlePageClick = (e: React.MouseEvent, id: string, index: number) => {
    // Prevent bubbling if necessary, though onClick on div usually captures it.
    
    if (e.ctrlKey || e.metaKey) {
       toggleSelection(id, true);
       setLastSelectedId(id);
    } else if (e.shiftKey) {
       // Range Selection
       if (lastSelectedId) {
          const startIdx = pages.findIndex(p => p.id === lastSelectedId);
          if (startIdx !== -1) {
             const low = Math.min(startIdx, index);
             const high = Math.max(startIdx, index);
             
             // Set selection to the range (standard behavior usually clears others, simplified here)
             const newSet = new Set<string>();
             for (let i = low; i <= high; i++) newSet.add(pages[i].id);
             setSelectedPageIds(newSet);
          }
       } else {
         // Fallback if no anchor
         setSelectedPageIds(new Set([id]));
         setLastSelectedId(id);
       }
    } else {
       // Single Select (clears others)
       setSelectedPageIds(new Set([id]));
       setLastSelectedId(id);
    }
  };

  const toggleSelection = (id: string, multi: boolean) => {
    const newSet = new Set(multi ? selectedPageIds : []);
    if (newSet.has(id)) newSet.delete(id);
    else newSet.add(id);
    setSelectedPageIds(newSet);
  };

  const selectAll = () => {
    if (selectedPageIds.size === pages.length) setSelectedPageIds(new Set());
    else setSelectedPageIds(new Set(pages.map(p => p.id)));
  };

  const rotateSelected = (deg: number) => {
    if (selectedPageIds.size === 0) return;
    setPages(prev => prev.map(p => {
      if (selectedPageIds.has(p.id)) {
         return { ...p, rotation: (p.rotation + deg + 360) % 360 };
      }
      return p;
    }));
  };

  const rotateSingle = (id: string, deg: number) => {
    setPages(prev => prev.map(p => p.id === id ? { ...p, rotation: (p.rotation + deg + 360) % 360 } : p));
  };

  const deleteSelected = () => {
    setPages(prev => prev.map(p => selectedPageIds.has(p.id) ? { ...p, isDeleted: true } : p));
    setSelectedPageIds(new Set());
    onToast("Pages marked for removal.", 'info');
  };

  const restorePage = (id: string) => {
    setPages(prev => prev.map(p => p.id === id ? { ...p, isDeleted: false } : p));
  };

  // Enhanced Move Logic: Handles both single page and bulk selection moves
  const handleMoveAction = (index: number, direction: 'left' | 'right') => {
    const pageId = pages[index].id;
    
    // If the card clicked is part of the selection, we move the ENTIRE selection
    if (selectedPageIds.has(pageId)) {
      moveSelected(direction);
    } else {
      // Otherwise, we move just that single page
      moveSingle(index, direction);
    }
  };

  const moveSingle = (fromIndex: number, direction: 'left' | 'right') => {
    const toIndex = direction === 'left' ? fromIndex - 1 : fromIndex + 1;
    if (toIndex < 0 || toIndex >= pages.length) return;
    
    const newPages = [...pages];
    const [moved] = newPages.splice(fromIndex, 1);
    newPages.splice(toIndex, 0, moved);
    setPages(newPages);
  };

  const moveSelected = (direction: 'left' | 'right') => {
    if (selectedPageIds.size === 0) return;
    const newPages = [...pages];
    
    // Bubble-sort style shift for selections to maintain relative order
    if (direction === 'left') {
      // Iterate forward
      for (let i = 1; i < newPages.length; i++) {
        // If current is selected AND previous is NOT selected, swap them
        if (selectedPageIds.has(newPages[i].id) && !selectedPageIds.has(newPages[i-1].id)) {
           [newPages[i], newPages[i-1]] = [newPages[i-1], newPages[i]];
        }
      }
    } else {
      // Iterate backward
      for (let i = newPages.length - 2; i >= 0; i--) {
        // If current is selected AND next is NOT selected, swap them
        if (selectedPageIds.has(newPages[i].id) && !selectedPageIds.has(newPages[i+1].id)) {
           [newPages[i], newPages[i+1]] = [newPages[i+1], newPages[i]];
        }
      }
    }
    setPages(newPages);
  };

  const moveToStart = () => {
    if (selectedPageIds.size === 0) return;
    const selected = pages.filter(p => selectedPageIds.has(p.id));
    const unselected = pages.filter(p => !selectedPageIds.has(p.id));
    setPages([...selected, ...unselected]);
  };

  const moveToEnd = () => {
    if (selectedPageIds.size === 0) return;
    const selected = pages.filter(p => selectedPageIds.has(p.id));
    const unselected = pages.filter(p => !selectedPageIds.has(p.id));
    setPages([...unselected, ...selected]);
  };

  // --- Bulk Reordering by File ---
  const sortPagesByFileName = () => {
    const sortedFiles = [...sourceFiles].sort((a, b) => a.name.localeCompare(b.name));
    const newPages: PDFPageMeta[] = [];
    
    sortedFiles.forEach(file => {
      const filePages = pages.filter(p => p.sourceFileId === file.id);
      // Sort pages within the file by their original index
      filePages.sort((a, b) => a.sourcePageIndex - b.sourcePageIndex);
      newPages.push(...filePages);
    });
    
    setPages(newPages);
    onToast("Workspace sorted by file name.", "success");
  };

  const groupPagesByFile = () => {
    const fileIdsInOrder: string[] = [];
    pages.forEach(p => {
      if (!fileIdsInOrder.includes(p.sourceFileId)) {
        fileIdsInOrder.push(p.sourceFileId);
      }
    });

    const newPages: PDFPageMeta[] = [];
    fileIdsInOrder.forEach(fileId => {
      const filePages = pages.filter(p => p.sourceFileId === fileId);
      filePages.sort((a, b) => a.sourcePageIndex - b.sourcePageIndex);
      newPages.push(...filePages);
    });

    setPages(newPages);
    onToast("Workspace grouped by file.", "success");
  };

  const reverseWorkspace = () => {
    setPages(prev => [...prev].reverse());
    onToast("Workspace order reversed.", "info");
  };

  const removeFileFromWorkspace = (fileId: string) => {
    setPages(prev => prev.filter(p => p.sourceFileId !== fileId));
    setSourceFiles(prev => prev.filter(f => f.id !== fileId));
    onToast("File and its pages removed.", "info");
  };

  // --- Drag and Drop Reordering ---

  const handleDragStart = (e: React.DragEvent, index: number) => {
    e.stopPropagation(); // Prevent bubbling to file upload zone
    setDraggedIndex(index);
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('application/x-woobie-page', index.toString());
    
    // Auto-select if not already selected to improve intuition
    if (!selectedPageIds.has(pages[index].id)) {
        setSelectedPageIds(new Set([pages[index].id]));
        setLastSelectedId(pages[index].id);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer.types.includes('application/x-woobie-page')) {
         e.dataTransfer.dropEffect = 'move';
    }
  };

  const handlePageDrop = (e: React.DragEvent, targetIndex: number) => {
    e.preventDefault();
    e.stopPropagation();
    
    const sourceIndexStr = e.dataTransfer.getData('application/x-woobie-page');
    if (!sourceIndexStr) return; 
    
    const sourceIndex = parseInt(sourceIndexStr, 10);
    if (isNaN(sourceIndex)) return;

    // Identify moving items
    const movingIds = new Set(selectedPageIds);
    // Ensure the dragged item is included (safety)
    movingIds.add(pages[sourceIndex].id);

    const pagesToMove = pages.filter(p => movingIds.has(p.id));
    const remainingPages = pages.filter(p => !movingIds.has(p.id));

    const targetPage = pages[targetIndex];
    
    // If dropping onto a page that is being moved, do nothing (no-op)
    if (movingIds.has(targetPage.id)) return;

    // Find index of target in the remaining items array
    let insertIndex = remainingPages.findIndex(p => p.id === targetPage.id);
    
    // Heuristic: If we dragged "forward" (source < target), insert AFTER target.
    if (sourceIndex < targetIndex) {
        insertIndex += 1;
    }

    const newPages = [...remainingPages];
    newPages.splice(insertIndex, 0, ...pagesToMove);
    
    setPages(newPages);
    setDraggedIndex(null);
  };

  const handleContainerDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    
    // Ignore internal drags of pages
    if (e.dataTransfer.types.includes('application/x-woobie-page')) return;
    
    handleFileUpload(e as unknown as DragEvent);
  };

  // --- Export Logic ---
  const handleExport = async () => {
    const activePages = pages.filter(p => !p.isDeleted);
    if (activePages.length === 0) return onToast('No pages to export.', 'error');

    setIsProcessing(true);
    setLoadingMsg('Constructing PDF...');
    setProgress(0);

    try {
      // 1. Group Pages based on Split Mode
      let pageGroups: PDFPageMeta[][] = [];
      
      if (splitMode === 'off') {
        pageGroups = [activePages];
      } else if (splitMode === 'every_n') {
        for (let i = 0; i < activePages.length; i += splitEveryN) {
          pageGroups.push(activePages.slice(i, i + splitEveryN));
        }
      } else if (splitMode === 'range') {
        // Simple range parsing: "1-5, 8, 10-12"
        const ranges = splitRange.split(',').map(s => s.trim());
        ranges.forEach(r => {
          if (r.includes('-')) {
            const [start, end] = r.split('-').map(n => parseInt(n));
            if (!isNaN(start) && !isNaN(end)) {
              pageGroups.push(activePages.slice(start - 1, end));
            }
          } else {
            const idx = parseInt(r);
            if (!isNaN(idx)) pageGroups.push([activePages[idx - 1]]);
          }
        });
      }

      if (pageGroups.length === 0) throw new Error("Invalid split configuration resulted in 0 pages.");

      // 2. Process Groups
      for (let gIdx = 0; gIdx < pageGroups.length; gIdx++) {
        const group = pageGroups[gIdx];
        setLoadingMsg(`Generating Document ${gIdx + 1} of ${pageGroups.length}...`);
        
        const newPdf = await PDFDocument.create();
        
        // Cache loaded source docs to save memory/time
        const loadedDocs: Record<string, any> = {};

        for (const p of group) {
           if (!loadedDocs[p.sourceFileId]) {
             const srcFile = sourceFiles.find(f => f.id === p.sourceFileId);
             if (srcFile) {
               // Load document
               const loadedDoc = await PDFDocument.load(srcFile.arrayBuffer, { ignoreEncryption: true });
               
               // Attempt flatten (for AcroForms) - XFA will ignore this
               try {
                  const form = loadedDoc.getForm();
                  form.flatten();
               } catch(e) {
                  // Ignore if no form or failure
               }

               loadedDocs[p.sourceFileId] = loadedDoc;
             }
           }
           
           const srcDoc = loadedDocs[p.sourceFileId];
           if (!srcDoc) continue;

           // --- CRITICAL FIX FOR XFA FORMS ---
           // If the user wants "Original" size and "100%" scale (Default),
           // we use DIRECT COPY (copyPages + addPage).
           // This carries over XFA data and complex annotations that `embedPage` destroys.
           const isDirectCopy = pageSizeMode === 'original' && targetScale === 1.0;

           if (isDirectCopy) {
              const [copiedPage] = await newPdf.copyPages(srcDoc, [p.sourcePageIndex]);
              
              // Handle rotation relative to existing rotation
              const existingRotation = copiedPage.getRotation().angle;
              const newRotation = (existingRotation + p.rotation) % 360;
              copiedPage.setRotation(degrees(newRotation));
              
              newPdf.addPage(copiedPage);

           } else {
             // Fallback for Resizing: Uses embedPage (May lose XFA data)
             const [copiedPage] = await newPdf.copyPages(srcDoc, [p.sourcePageIndex]);
             
             let embeddedPage = null;
             try {
               embeddedPage = await newPdf.embedPage(copiedPage);
             } catch (e) {
               console.warn(`Skipping content draw for page ${p.sourcePageIndex}`, e);
             }

             const { width: srcW, height: srcH } = copiedPage.getSize();
             let targetW = customDims.width;
             let targetH = customDims.height;

             if (pageSizeMode === 'a4') { targetW = PAGE_SIZES.a4.width; targetH = PAGE_SIZES.a4.height; }
             else if (pageSizeMode === 'letter') { targetW = PAGE_SIZES.letter.width; targetH = PAGE_SIZES.letter.height; }
             else if (pageSizeMode === 'legal') { targetW = PAGE_SIZES.legal.width; targetH = PAGE_SIZES.legal.height; }
             else if (pageSizeMode === 'original') {
                const isRotatedSide = p.rotation % 180 !== 0;
                targetW = isRotatedSide ? srcH : srcW;
                targetH = isRotatedSide ? srcW : srcH;
             }

             const page = newPdf.addPage([targetW, targetH]);

             if (embeddedPage) {
                // Scaling & Centering Logic
                const isRotatedSide = p.rotation % 180 !== 0;
                const visualSrcW = isRotatedSide ? srcH : srcW;
                const visualSrcH = isRotatedSide ? srcW : srcH;

                const scaleX = targetW / visualSrcW;
                const scaleY = targetH / visualSrcH;
                const finalScale = Math.min(scaleX, scaleY) * targetScale;

                const drawnW = srcW * finalScale;
                const drawnH = srcH * finalScale;
                const cx = targetW / 2;
                const cy = targetH / 2;
                const rot = (p.rotation % 360 + 360) % 360;

                let x = 0, y = 0;
                if (rot === 0) { x = cx - drawnW / 2; y = cy - drawnH / 2; }
                else if (rot === 90) { x = cx + drawnH / 2; y = cy - drawnW / 2; }
                else if (rot === 180) { x = cx + drawnW / 2; y = cy + drawnH / 2; }
                else if (rot === 270) { x = cx - drawnH / 2; y = cy + drawnW / 2; }

                page.drawPage(embeddedPage, { x, y, width: drawnW, height: drawnH, rotate: degrees(rot) });
             }
           }
        }

        if (scrubMetadata) {
          newPdf.setTitle('Woobie Clean Export');
          newPdf.setCreator('Woobie ClaimPilot');
          newPdf.setProducer('Secure Offline Enclave');
        }

        const pdfBytes = await newPdf.save();
        const blob = new Blob([pdfBytes], { type: 'application/pdf' });
        const url = URL.createObjectURL(blob);
        
        // --- TRIGGER DOWNLOAD ---
        const link = document.createElement('a');
        link.href = url;
        const name = outputFilename || `Woobie_Export_${Date.now()}`;
        link.download = `${name}${pageGroups.length > 1 ? `_${gIdx+1}` : ''}.pdf`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        
        // Clean up object URL after a short delay
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        
        setProgress(Math.round(((gIdx + 1) / pageGroups.length) * 100));
      }

      onToast('Export complete. File downloaded.', 'success');

    } catch (e) {
      console.error(e);
      onToast('Export failed: ' + (e as Error).message, 'error');
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div 
      className="w-full h-full flex flex-col gap-6 animate-fade-in"
      onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleContainerDrop}
    >
      {/* Loading Overlay */}
      {isProcessing && (
        <div className="fixed inset-0 z-[100] bg-black/80 backdrop-blur-md flex items-center justify-center">
          <div className="bg-[#1a1a1a] border border-white/10 p-10 rounded-3xl shadow-2xl flex flex-col items-center max-w-sm w-full">
            <div className="w-16 h-16 border-4 border-t-[#6b7667] border-white/10 rounded-full animate-spin mb-6"></div>
            <h3 className="text-xl font-bold text-white mb-2">Working...</h3>
            <p className="text-xs text-gray-400 uppercase tracking-widest mb-6 text-center">{loadingMsg}</p>
            <div className="w-full h-2 bg-white/5 rounded-full overflow-hidden">
               <div className="h-full bg-[#6b7667] transition-all duration-300" style={{ width: `${progress}%` }}></div>
            </div>
          </div>
        </div>
      )}

      {/* Header / Toolbar */}
      <div className="fluent-glass p-6 rounded-[30px] border border-white/10 flex flex-col xl:flex-row gap-6 items-center justify-between sticky top-24 z-40 shadow-2xl bg-[#0f0f0f]/95">
        <div className="flex items-center gap-4 w-full xl:w-auto">
          <button onClick={onBack} className="p-3 hover:bg-white/10 rounded-full transition-colors">
            <ICONS.ChevronLeft className="w-6 h-6 text-gray-400" />
          </button>
          <div>
            <h2 className="text-2xl font-bold text-white flex items-center gap-3">
              PDF Workshop
              <span className="text-xs bg-[#6b7667] px-3 py-1 rounded-full">{pages.length} Pages</span>
            </h2>
          </div>
        </div>

        {/* Global Actions */}
        <div className="flex items-center gap-3 flex-wrap justify-center">
           {selectedPageIds.size > 0 && (
             <div className="flex items-center gap-2 bg-[#6b7667]/20 px-4 py-2 rounded-2xl border border-[#6b7667]/30 mr-4">
               <span className="text-xs font-bold text-[#a3ae9f] uppercase tracking-wider">{selectedPageIds.size} Selected</span>
               
               {/* Bulk Move Buttons */}
               <button onClick={(e) => { e.preventDefault(); moveToStart(); }} className="p-2 hover:bg-white/10 rounded-lg flex -space-x-1" title="Move Selected to Start">
                 <ICONS.ChevronLeft className="w-4 h-4" />
                 <ICONS.ChevronLeft className="w-4 h-4" />
               </button>
               
               <button onClick={(e) => { e.preventDefault(); moveSelected('left'); }} className="p-2 hover:bg-white/10 rounded-lg" title="Move Selected Left"><ICONS.ChevronLeft className="w-4 h-4" /></button>
               <button onClick={(e) => { e.preventDefault(); moveSelected('right'); }} className="p-2 hover:bg-white/10 rounded-lg" title="Move Selected Right"><ICONS.ChevronLeft className="w-4 h-4 rotate-180" /></button>
               
               <button onClick={(e) => { e.preventDefault(); moveToEnd(); }} className="p-2 hover:bg-white/10 rounded-lg flex -space-x-1" title="Move Selected to End">
                 <ICONS.ChevronLeft className="w-4 h-4 rotate-180" />
                 <ICONS.ChevronLeft className="w-4 h-4 rotate-180" />
               </button>

               <div className="w-[1px] h-4 bg-white/20 mx-1"></div>

               <button onClick={(e) => { e.preventDefault(); rotateSelected(-90); }} className="p-2 hover:bg-white/10 rounded-lg" title="Rotate Left"><ICONS.Rotate className="w-4 h-4 rotate-180" /></button>
               <button onClick={(e) => { e.preventDefault(); rotateSelected(90); }} className="p-2 hover:bg-white/10 rounded-lg" title="Rotate Right"><ICONS.Rotate className="w-4 h-4" /></button>
               <button onClick={deleteSelected} className="p-2 hover:bg-red-500/20 text-red-400 rounded-lg" title="Remove"><ICONS.Trash className="w-4 h-4" /></button>
             </div>
           )}

           <button onClick={() => fileInputRef.current?.click()} className="px-6 py-3 bg-white text-black rounded-full font-bold text-xs uppercase tracking-widest hover:bg-gray-200 transition-colors shadow-lg flex items-center gap-2">
             <ICONS.Pdf className="w-4 h-4" /> Add PDF
           </button>
           
           <input type="file" ref={fileInputRef} hidden accept=".pdf" multiple onChange={handleFileUpload} />
        </div>
      </div>

      {/* Main Workspace */}
      <div className="flex-1 flex gap-6 min-h-0">
        {/* Settings Sidebar */}
        <div className="w-80 flex-shrink-0 fluent-glass rounded-[30px] p-6 border border-white/10 overflow-y-auto custom-scrollbar flex flex-col gap-8 bg-[#121212]/50">
           <div>
              <h3 className="text-xs font-black text-gray-500 uppercase tracking-widest mb-4">Output Configuration</h3>
              
              <div className="space-y-4">
                 <div className="flex flex-col gap-2">
                    <label className="text-[10px] font-bold text-gray-400 uppercase">Target Page Size</label>
                    <select 
                      value={pageSizeMode} 
                      onChange={(e) => setPageSizeMode(e.target.value as PageSizeMode)}
                      className="bg-black/40 border border-white/10 rounded-xl px-4 py-2 text-sm text-white focus:border-[#6b7667] outline-none"
                    >
                      <option value="original">Match Original (Safe Mode)</option>
                      <option value="a4">Force A4</option>
                      <option value="letter">Force US Letter</option>
                      <option value="legal">Force US Legal</option>
                    </select>
                 </div>

                 <div className="flex flex-col gap-2">
                    <label className="text-[10px] font-bold text-gray-400 uppercase">Content Scale ({Math.round(targetScale * 100)}%)</label>
                    <input 
                      type="range" min="0.5" max="1.0" step="0.05" 
                      value={targetScale}
                      onChange={(e) => setTargetScale(parseFloat(e.target.value))}
                      className="accent-[#6b7667] h-1.5 bg-gray-700 rounded-lg appearance-none cursor-pointer"
                    />
                 </div>

                 <div className="flex items-center gap-3 p-3 bg-black/20 rounded-xl border border-white/5">
                    <input 
                      type="checkbox" 
                      checked={scrubMetadata} 
                      onChange={(e) => setScrubMetadata(e.target.checked)}
                      className="w-4 h-4 accent-[#6b7667] rounded"
                    />
                    <span className="text-xs text-gray-300">Scrub Metadata</span>
                 </div>
              </div>
           </div>

           <div>
              <h3 className="text-xs font-black text-gray-500 uppercase tracking-widest mb-4">Bulk Reordering</h3>
              <div className="grid grid-cols-1 gap-2">
                 <button 
                   onClick={sortPagesByFileName}
                   className="w-full py-3 rounded-xl bg-white/5 border border-white/10 text-[10px] font-bold uppercase tracking-widest text-gray-300 hover:bg-white/10 transition-all flex items-center justify-center gap-2"
                 >
                    <ICONS.ArrowRight className="w-3 h-3 rotate-90" /> Sort by File Name
                 </button>
                 <button 
                   onClick={groupPagesByFile}
                   className="w-full py-3 rounded-xl bg-white/5 border border-white/10 text-[10px] font-bold uppercase tracking-widest text-gray-300 hover:bg-white/10 transition-all flex items-center justify-center gap-2"
                 >
                    <ICONS.Switch className="w-3 h-3" /> Group by File
                 </button>
                 <button 
                   onClick={reverseWorkspace}
                   className="w-full py-3 rounded-xl bg-white/5 border border-white/10 text-[10px] font-bold uppercase tracking-widest text-gray-300 hover:bg-white/10 transition-all flex items-center justify-center gap-2"
                 >
                    <ICONS.Rotate className="w-3 h-3" /> Reverse Order
                 </button>
              </div>
           </div>

           {sourceFiles.length > 0 && (
             <div>
                <h3 className="text-xs font-black text-gray-500 uppercase tracking-widest mb-4">Source Documents</h3>
                <div className="space-y-2 max-h-48 overflow-y-auto custom-scrollbar pr-2">
                   {sourceFiles.map(file => (
                      <div key={file.id} className="flex items-center justify-between p-3 bg-black/20 rounded-xl border border-white/5 group">
                         <div className="flex flex-col truncate">
                            <span className="text-[10px] font-bold text-white truncate">{file.name}</span>
                            <span className="text-[8px] text-gray-500 uppercase">{pages.filter(p => p.sourceFileId === file.id).length} Pages</span>
                         </div>
                         <button 
                           onClick={() => removeFileFromWorkspace(file.id)}
                           className="p-1.5 text-red-400 opacity-0 group-hover:opacity-100 transition-opacity hover:bg-red-500/10 rounded-lg"
                         >
                            <ICONS.Trash className="w-3 h-3" />
                         </button>
                      </div>
                   ))}
                </div>
             </div>
           )}

           <div>
              <h3 className="text-xs font-black text-gray-500 uppercase tracking-widest mb-4">Split & Merge</h3>
              <div className="flex flex-col gap-3">
                 <div className="flex bg-black/40 rounded-xl p-1 border border-white/5">
                    {(['off', 'range', 'every_n'] as SplitMode[]).map(m => (
                       <button 
                         key={m}
                         onClick={() => setSplitMode(m)}
                         className={`flex-1 py-2 rounded-lg text-[10px] font-bold uppercase transition-all ${splitMode === m ? 'bg-[#6b7667] text-white shadow-lg' : 'text-gray-500 hover:text-white'}`}
                       >
                         {m === 'off' ? 'Merge' : m === 'range' ? 'Range' : 'Every N'}
                       </button>
                    ))}
                 </div>
                 
                 {splitMode === 'every_n' && (
                    <div className="flex items-center gap-3 animate-fade-in">
                       <span className="text-xs text-gray-400">Split every</span>
                       <input 
                         type="number" min="1" 
                         value={splitEveryN}
                         onChange={(e) => setSplitEveryN(parseInt(e.target.value))}
                         className="w-16 bg-black/40 border border-white/10 rounded-lg px-2 py-1 text-center text-white"
                       />
                       <span className="text-xs text-gray-400">pages</span>
                    </div>
                 )}

                 {splitMode === 'range' && (
                    <div className="flex flex-col gap-1 animate-fade-in">
                       <input 
                         type="text" 
                         placeholder="e.g. 1-3, 5, 8-10"
                         value={splitRange}
                         onChange={(e) => setSplitRange(e.target.value)}
                         className="w-full bg-black/40 border border-white/10 rounded-lg px-3 py-2 text-white text-sm"
                       />
                       <span className="text-[9px] text-gray-500">Comma separated groups</span>
                    </div>
                 )}
              </div>
           </div>

           <div className="mt-auto">
              <input 
                 type="text" 
                 placeholder="Output Filename (Optional)" 
                 value={outputFilename}
                 onChange={(e) => setOutputFilename(e.target.value)}
                 className="w-full bg-transparent border-b border-white/10 px-0 py-2 text-sm text-white placeholder-gray-600 focus:border-[#6b7667] outline-none mb-4"
              />
              <button 
                onClick={handleExport}
                disabled={pages.filter(p => !p.isDeleted).length === 0}
                className="w-full py-4 rounded-2xl bg-[#6b7667] text-white font-black text-xs uppercase tracking-widest hover:brightness-110 active:scale-95 transition-all shadow-[0_10px_30px_-10px_rgba(107,118,103,0.5)] disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                 <ICONS.Save className="w-4 h-4" /> Export Document
              </button>
           </div>
        </div>

        {/* Grid Area */}
        <div className="flex-1 fluent-glass rounded-[30px] border border-white/10 p-8 overflow-y-auto custom-scrollbar bg-black/20">
           {pages.length === 0 ? (
              <div className={`h-full border-4 border-dashed rounded-[40px] flex flex-col items-center justify-center transition-all ${isDragging ? 'border-[#6b7667] bg-[#6b7667]/10' : 'border-white/5'}`}>
                 <ICONS.Pdf className="w-16 h-16 text-gray-600 mb-6" />
                 <h3 className="text-xl font-bold text-gray-400 mb-2">Workspace Empty</h3>
                 <p className="text-sm text-gray-600">Drag PDF files here to begin</p>
              </div>
           ) : (
             <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-6">
                {pages.map((page, index) => (
                   <div 
                     key={page.id}
                     draggable={true}
                     onDragStart={(e) => handleDragStart(e, index)}
                     onDragOver={handleDragOver}
                     onDrop={(e) => handlePageDrop(e, index)}
                     onClick={(e) => handlePageClick(e, page.id, index)}
                     className={`relative group rounded-[20px] transition-all duration-300 ${page.isDeleted ? 'opacity-30 grayscale scale-95' : 'hover:-translate-y-1'} ${selectedPageIds.has(page.id) ? 'ring-2 ring-[#6b7667] bg-[#6b7667]/10' : ''} ${draggedIndex === index ? 'opacity-40 scale-90' : ''}`}
                   >
                      <div className="aspect-[1/1.414] bg-white rounded-[15px] overflow-hidden shadow-lg relative cursor-pointer border border-transparent">
                         <img 
                           src={page.thumbnailUrl} 
                           className="w-full h-full object-contain pointer-events-none" 
                           style={{ transform: `rotate(${page.rotation}deg)`, transition: 'transform 0.3s' }} 
                           alt={`Page ${index + 1}`}
                         />
                         
                         {/* Selection Checkbox */}
                         <div 
                           onClick={(e) => { e.stopPropagation(); toggleSelection(page.id, true); setLastSelectedId(page.id); }}
                           className={`absolute top-3 left-3 w-6 h-6 rounded-full border-2 flex items-center justify-center transition-all z-10 ${selectedPageIds.has(page.id) ? 'bg-[#6b7667] border-[#6b7667]' : 'border-gray-300 bg-white/80'}`}
                         >
                            {selectedPageIds.has(page.id) && <div className="w-2 h-2 bg-white rounded-full"></div>}
                         </div>

                         {/* Page Number */}
                         <div className="absolute bottom-3 right-3 bg-black/70 text-white text-[10px] font-bold px-2 py-1 rounded-md backdrop-blur-sm">
                            {index + 1}
                         </div>

                         {/* Hover Actions */}
                         <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col items-center justify-center gap-3 backdrop-blur-[1px]">
                            {!page.isDeleted ? (
                               <>
                                 <div className="flex gap-2">
                                    <button onClick={(e) => { e.preventDefault(); e.stopPropagation(); rotateSingle(page.id, -90); }} className="p-2 bg-white rounded-full text-black hover:scale-110"><ICONS.Rotate className="w-4 h-4 rotate-180" /></button>
                                    <button onClick={(e) => { e.preventDefault(); e.stopPropagation(); rotateSingle(page.id, 90); }} className="p-2 bg-white rounded-full text-black hover:scale-110"><ICONS.Rotate className="w-4 h-4" /></button>
                                 </div>
                                 <button onClick={(e) => { e.preventDefault(); e.stopPropagation(); toggleSelection(page.id, false); deleteSelected(); }} className="px-4 py-1.5 bg-red-500 text-white text-[10px] font-bold uppercase rounded-full hover:bg-red-600">Exclude</button>
                               </>
                            ) : (
                               <button onClick={(e) => { e.preventDefault(); e.stopPropagation(); restorePage(page.id); }} className="px-4 py-1.5 bg-green-600 text-white text-[10px] font-bold uppercase rounded-full hover:bg-green-700">Restore</button>
                            )}
                         </div>
                      </div>
                      
                      {/* Sort Controls */}
                      <div className="flex justify-between mt-2 opacity-0 group-hover:opacity-100 transition-opacity px-2">
                         <button onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleMoveAction(index, 'left'); }} className="text-gray-500 hover:text-white"><ICONS.ChevronLeft className="w-4 h-4" /></button>
                         <button onClick={(e) => { e.preventDefault(); e.stopPropagation(); handleMoveAction(index, 'right'); }} className="text-gray-500 hover:text-white"><ICONS.ChevronLeft className="w-4 h-4 rotate-180" /></button>
                      </div>
                   </div>
                ))}
             </div>
           )}
        </div>
      </div>
    </div>
  );
};

export default PDFToolkit;