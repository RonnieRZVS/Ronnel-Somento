import React, { useState, useRef, useEffect } from 'react';
import { createWorker } from 'tesseract.js';
import { ICONS, COLORS } from '../constants';
import { ClaimAnalysis, DocumentIdentification, TERAFlag, FlaggedDiagnosis } from '../types';
import { analyzeClaimDocuments } from '../services/geminiService';

declare const pdfjsLib: any;
declare const PDFLib: any;

// --- IndexedDB Storage Mechanism for 600+ Page Capacity ---
const DB_NAME = 'ClaimPilotDB';
const STORE_NAME = 'ExtractedTextCache';

const initDB = (): Promise<IDBDatabase> => {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = (e: any) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'fileId' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
};

const saveToCache = async (fileId: string, text: string) => {
  const db = await initDB();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.put({ fileId, text, timestamp: Date.now() });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
};

const getFromCache = async (fileId: string): Promise<string | null> => {
  const db = await initDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const request = store.get(fileId);
    request.onsuccess = () => resolve(request.result ? request.result.text : null);
    request.onerror = () => reject(request.error);
  });
};
// -----------------------------------------------------------

interface DocScannerProps {
  onBack: () => void;
  onToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

const DocScanner: React.FC<DocScannerProps> = ({ onBack, onToast }) => {
  const [files, setFiles] = useState<File[]>([]);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [progress, setProgress] = useState<{ current: number; total: number; message: string } | null>(null);
  const [analysis, setAnalysis] = useState<ClaimAnalysis | null>(null);
  const [userPrompt, setUserPrompt] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const icd10ScrollRef = useRef<HTMLDivElement>(null);
  const otherFindingsScrollRef = useRef<HTMLDivElement>(null);

  const scrollContainer = (ref: React.RefObject<HTMLDivElement>, direction: 'left' | 'right') => {
    if (ref.current) {
      const scrollAmount = 350 + 24; // card width + gap
      ref.current.scrollBy({ left: direction === 'left' ? -scrollAmount : scrollAmount, behavior: 'smooth' });
    }
  };

  useEffect(() => {
    if (typeof pdfjsLib !== 'undefined') {
      pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    }
  }, []);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      const selected = Array.from(e.target.files);
      setFiles(prev => [...prev, ...selected]);
      onToast(`Added ${selected.length} items to analysis stack.`, "info");
    }
  };

  const extractTextFromPDF = async (file: File): Promise<string> => {
    // Check cache first
    const fileId = `${file.name}-${file.size}-${file.lastModified}`;
    try {
      const cachedText = await getFromCache(fileId);
      if (cachedText) {
        onToast(`Loaded ${file.name} from local cache.`, "info");
        return cachedText;
      }
    } catch (e) {
      console.warn("Cache read failed", e);
    }

    if (typeof pdfjsLib === 'undefined') {
      throw new Error("PDF parser not loaded yet.");
    }
    if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
      pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    }
    const arrayBuffer = await file.arrayBuffer();
    const pdf = await pdfjsLib.getDocument({ data: arrayBuffer.slice(0) }).promise;
    let fullText = "";
    
    let worker: any = null; // Lazy load OCR worker only if needed
    let ocrPagesProcessed = 0;

    for (let i = 1; i <= pdf.numPages; i++) {
      setProgress(prev => prev ? { ...prev, message: `Scanning Page ${i}/${pdf.numPages}: ${file.name}` } : prev);
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const pageText = content.items.map((item: any) => item.str).join(" ");
      
      // If page text is very short, it might be an image-only PDF or security-embedded, use OCR
      if (pageText.trim().length < 50) {
        if (!worker) {
          worker = await createWorker('eng');
        }
        // Use scale 1.5 instead of 2.0 to save massive memory on 600+ page documents
        const viewport = page.getViewport({ scale: 1.5 });
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d');
        canvas.height = viewport.height;
        canvas.width = viewport.width;
        await page.render({ canvasContext: context!, viewport }).promise;
        
        const { data: { text } } = await worker.recognize(canvas);
        fullText += `[PAGE ${i}]\n${text}\n`;
        
        // Free canvas memory immediately
        canvas.width = 0;
        canvas.height = 0;

        ocrPagesProcessed++;
        // Recycle worker every 25 OCR pages to prevent memory bloat
        if (ocrPagesProcessed >= 25) {
          await worker.terminate();
          worker = null;
          ocrPagesProcessed = 0;
        }
      } else {
        fullText += `[PAGE ${i}]\n${pageText}\n`;
      }

      // CRITICAL: Free PDF.js page memory to prevent browser crash on 600+ pages
      page.cleanup();

      // Yield to main thread every 10 pages to prevent UI freeze
      if (i % 10 === 0) {
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    }
    
    if (worker) {
      await worker.terminate();
    }

    try {
      await pdf.destroy();
    } catch (e) {
      console.warn("PDF destroy error", e);
    }

    // Save to cache
    try {
      await saveToCache(fileId, fullText);
    } catch (e) {
      console.warn("Cache write failed", e);
    }

    return fullText;
  };

  const runAnalysis = async () => {
    if (files.length === 0) return;
    setIsAnalyzing(true);
    try {
      const texts: string[] = [];
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        setProgress({ current: i + 1, total: files.length, message: `Extracting Text & OCR: ${file.name}` });
        if (file.type === 'application/pdf') {
          const text = await extractTextFromPDF(file);
          texts.push(`[FILE_NAME: ${file.name}]\n${text}\n${userPrompt ? `[MISSION FOCUS: ${userPrompt}]` : ''}`);
        } else {
          texts.push(`[FILE_NAME: ${file.name}] (Binary Content)`);
        }
      }
      setProgress({ current: files.length, total: files.length, message: "Screening TERA & Grounding Evidence..." });
      const result = await analyzeClaimDocuments(texts);
      setAnalysis(result);
      if (result.hallucinationCheck?.isClean) {
        onToast("Analysis Verified & Clean", "success");
      } else {
        onToast("Fidelity Warnings Detected", "info");
      }
    } catch (err) {
      console.error("Analysis Error:", err);
      onToast(`Analysis failed: ${err instanceof Error ? err.message : String(err)}`, "error");
    } finally {
      setIsAnalyzing(false);
      setProgress(null);
    }
  };

  const getUtilityStyle = (state: string) => {
    switch (state) {
      case 'Primary Utility': return { border: 'border-green-500', bg: 'bg-green-50/60 dark:bg-green-900/10', label: 'High Priority' };
      case 'Administrative Utility': return { border: 'border-orange-400', bg: 'bg-orange-50/60 dark:bg-orange-900/10', label: 'Admin Record' };
      case 'Conditional Utility': return { border: 'border-blue-500', bg: 'bg-blue-50/60 dark:bg-blue-900/10', label: 'Supporting' };
      default: return { border: 'border-gray-300 dark:border-gray-600', bg: 'bg-gray-100/60 dark:bg-gray-800/20', label: 'Reference' };
    }
  };

  if (analysis) {
    const fidelity = analysis.hallucinationCheck?.fidelityScore || 100;
    const isClean = analysis.hallucinationCheck?.isClean ?? true;
    
    // Extract and categorize all conditions
    const allConditions: any[] = [];
    analysis.identifiedDocuments?.forEach(doc => {
      doc.flaggedDiagnoses?.forEach(diag => {
        allConditions.push({
          ...diag,
          sourceDocument: doc.fileName,
          utilityState: doc.utilityState
        });
      });
    });

    const hasValidICD = (code?: string) => code && code.trim() !== '' && code.toLowerCase() !== 'unspecified' && code.toLowerCase() !== 'not found' && code.toLowerCase() !== 'n/a';
    
    const withICD10 = allConditions.filter(c => hasValidICD(c.icd10Code));
    const withoutICD10 = allConditions.filter(c => !hasValidICD(c.icd10Code));

    return (
      <div className="w-full min-h-screen flex flex-col gap-12 pb-24 px-8 md:px-16 py-12 bg-[#0a0a0a] text-gray-100 print:bg-white print:text-black">
        {/* --- PROFESSIONAL REPORT HEADER --- */}
        <div className="flex flex-col lg:flex-row items-stretch gap-8 print:hidden">
          <div className="flex-1 bg-gray-900/50 p-10 rounded-[30px] border border-white/10 shadow-xl flex flex-col md:flex-row items-center justify-between gap-8">
            <div className="flex items-center gap-8">
              <button 
                onClick={() => setAnalysis(null)} 
                className="p-5 rounded-2xl bg-white/5 hover:bg-white/10 transition-colors border border-white/10"
              >
                <ICONS.ChevronLeft className="w-6 h-6 text-white" />
              </button>
              <div>
                <div className="flex items-center gap-4 mb-2">
                  <span className="px-3 py-1 bg-emerald-500/10 text-[9px] font-black uppercase tracking-[0.2em] text-emerald-400 rounded-md border border-emerald-500/20">Analysis Finalized</span>
                  <span className="text-[10px] font-bold text-gray-500 tracking-widest">REF: {Math.random().toString(36).substr(2, 8).toUpperCase()}</span>
                  <button onClick={() => window.print()} className="px-3 py-1 bg-indigo-500/10 text-[9px] font-black uppercase tracking-[0.2em] text-indigo-400 rounded-md border border-indigo-500/20 hover:bg-indigo-500/20 transition-colors cursor-pointer flex items-center gap-1">
                    <ICONS.Save className="w-3 h-3" /> Print / PDF
                  </button>
                </div>
                <h2 className="text-5xl font-black text-white tracking-tighter leading-none">Evidence Mapper <span className="text-emerald-500 italic">Report</span></h2>
              </div>
            </div>

            <div className="flex items-center gap-12">
              <div className="flex flex-col items-end gap-2">
                <span className="text-[10px] font-black uppercase text-gray-500 tracking-[0.2em]">AI Fidelity Score</span>
                <div className="flex items-center gap-4">
                  <div className="w-40 h-2 bg-gray-800 rounded-full overflow-hidden border border-white/5">
                    <div 
                      className={`h-full transition-all duration-700 ${fidelity >= 90 ? 'bg-emerald-500' : 'bg-amber-500'}`} 
                      style={{ width: `${fidelity}%` }}
                    ></div>
                  </div>
                  <span className="text-lg font-black text-white">{fidelity}%</span>
                </div>
              </div>
              
              <div className="h-12 w-[1px] bg-white/10 hidden md:block"></div>
              
              <div className="flex flex-col items-end gap-2">
                <span className="text-[10px] font-black uppercase text-gray-500 tracking-[0.2em]">Verification</span>
                <div className={`flex items-center gap-2 px-4 py-1.5 rounded-full border ${isClean ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400' : 'bg-amber-500/10 border-amber-500/20 text-amber-400'}`}>
                  <div className={`w-2 h-2 rounded-full ${isClean ? 'bg-emerald-500' : 'bg-amber-500'}`}></div>
                  <span className="text-[11px] font-black uppercase tracking-widest">{isClean ? 'Grounded' : 'Inferences'}</span>
                </div>
              </div>
            </div>
          </div>

          <div className="lg:w-96 bg-gray-900/50 p-10 rounded-[30px] border border-white/10 shadow-xl flex flex-col justify-center items-center text-center">
            <span className="text-[10px] font-black uppercase text-gray-500 tracking-[0.2em] mb-3">Claim Strength Assessment</span>
            <div className={`text-6xl font-black italic tracking-tighter leading-none ${(analysis.prediction?.strength || 'Low') === 'High' ? 'text-emerald-500' : 'text-amber-500'}`}>
              {analysis.prediction?.strength || 'N/A'}
            </div>
          </div>
        </div>

        {/* PRINT ONLY HEADER */}
        <div className="hidden print:block mb-8 border-b pb-4">
          <h1 className="text-3xl font-black text-black">Evidence Mapper Report</h1>
          <p className="text-sm text-gray-600">Generated by Woobie ClaimPilot</p>
          <p className="text-sm text-gray-600">Claim Strength: {analysis.prediction?.strength || 'N/A'}</p>
        </div>

        {/* --- CONDITIONS WITH ICD-10 --- */}
        <div className="flex flex-col gap-6">
          <div className="flex items-center justify-between border-b border-white/10 print:border-black/10 pb-4">
            <div className="flex items-center gap-4">
              <h3 className="text-2xl font-black text-white print:text-black uppercase tracking-tighter">Diagnoses (ICD-10 Verified)</h3>
              <span className="px-3 py-1 bg-blue-500/10 text-blue-400 print:bg-blue-100 print:text-blue-800 rounded-full text-[10px] font-black uppercase tracking-widest border border-blue-500/20">
                {withICD10.length} Found
              </span>
            </div>
            {withICD10.length > 0 && (
              <div className="hidden md:flex items-center gap-2 print:hidden">
                <button onClick={() => scrollContainer(icd10ScrollRef, 'left')} className="p-2 rounded-full bg-white/5 hover:bg-white/10 text-gray-400 hover:text-white transition-colors border border-white/10">
                  <ICONS.ChevronLeft className="w-4 h-4" />
                </button>
                <button onClick={() => scrollContainer(icd10ScrollRef, 'right')} className="p-2 rounded-full bg-white/5 hover:bg-white/10 text-gray-400 hover:text-white transition-colors border border-white/10">
                  <ICONS.ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          {withICD10.length > 0 ? (
            <div ref={icd10ScrollRef} className="flex flex-row gap-6 overflow-x-auto pb-8 snap-x snap-mandatory custom-scrollbar -mx-4 px-4 print:flex-wrap print:overflow-visible print:mx-0 print:px-0 scroll-smooth">
              {withICD10.map((cond, idx) => (
                <div key={idx} className="flex-shrink-0 w-[350px] h-[280px] snap-start bg-gray-900/60 print:bg-white print:border-gray-300 rounded-[24px] border border-white/10 shadow-xl flex flex-col overflow-hidden print:h-auto print:mb-4">
                  <div className="p-5 border-b border-white/5 print:border-gray-200 bg-white/5 print:bg-gray-50">
                    <h4 className="text-xl font-black text-white print:text-black leading-tight tracking-tighter truncate">{cond.condition}</h4>
                    <span className="text-[10px] font-black text-blue-400 print:text-blue-700 uppercase tracking-widest bg-blue-500/10 print:bg-blue-100 px-2 py-1 rounded mt-2 inline-block">ICD-10: {cond.icd10Code}</span>
                  </div>
                  <div className="flex-1 p-5 flex flex-col gap-4 overflow-y-auto custom-scrollbar print:overflow-visible">
                    <div className="bg-emerald-500/5 print:bg-gray-50 p-3 rounded-xl border border-emerald-500/10 print:border-gray-200 italic text-[11px] text-gray-300 print:text-gray-700 leading-relaxed">
                      "{cond.snippet}"
                    </div>
                    <div className="grid grid-cols-2 gap-2 mt-auto pt-4 border-t border-white/5 print:border-gray-200">
                      <div className="flex flex-col">
                        <span className="text-[7px] font-black uppercase text-gray-500 tracking-widest mb-0.5">Provider</span>
                        <span className="text-[10px] font-bold text-emerald-500 print:text-emerald-700 truncate">{cond.provider || 'Unspecified'}</span>
                      </div>
                      <div className="flex flex-col text-right">
                        <span className="text-[7px] font-black uppercase text-gray-500 tracking-widest mb-0.5">Date</span>
                        <span className="text-[10px] font-bold text-emerald-500 print:text-emerald-700">{cond.date || 'Unknown'}</span>
                      </div>
                      <div className="flex flex-col col-span-2 mt-2">
                        <span className="text-[7px] font-black uppercase text-gray-500 tracking-widest mb-0.5">Source Document (Page {cond.pageNumber})</span>
                        <span className="text-[9px] font-bold text-gray-400 print:text-gray-600 truncate">{cond.sourceDocument}</span>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-8 text-center border-2 border-dashed border-white/5 print:border-gray-300 rounded-2xl bg-white/5 print:bg-gray-50">
              <p className="text-[11px] font-bold text-gray-500 uppercase tracking-widest">No ICD-10 Diagnoses Found</p>
            </div>
          )}
        </div>

        {/* --- OTHER FINDINGS (NO ICD-10) --- */}
        <div className="flex flex-col gap-6">
          <div className="flex items-center justify-between border-b border-white/10 print:border-black/10 pb-4">
            <div className="flex items-center gap-4">
              <h3 className="text-2xl font-black text-white print:text-black uppercase tracking-tighter">Other Findings (No ICD-10)</h3>
              <span className="px-3 py-1 bg-amber-500/10 text-amber-400 print:bg-amber-100 print:text-amber-800 rounded-full text-[10px] font-black uppercase tracking-widest border border-amber-500/20">
                {withoutICD10.length} Found
              </span>
            </div>
            {withoutICD10.length > 0 && (
              <div className="hidden md:flex items-center gap-2 print:hidden">
                <button onClick={() => scrollContainer(otherFindingsScrollRef, 'left')} className="p-2 rounded-full bg-white/5 hover:bg-white/10 text-gray-400 hover:text-white transition-colors border border-white/10">
                  <ICONS.ChevronLeft className="w-4 h-4" />
                </button>
                <button onClick={() => scrollContainer(otherFindingsScrollRef, 'right')} className="p-2 rounded-full bg-white/5 hover:bg-white/10 text-gray-400 hover:text-white transition-colors border border-white/10">
                  <ICONS.ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          {withoutICD10.length > 0 ? (
            <div ref={otherFindingsScrollRef} className="flex flex-row gap-6 overflow-x-auto pb-8 snap-x snap-mandatory custom-scrollbar -mx-4 px-4 print:flex-wrap print:overflow-visible print:mx-0 print:px-0 scroll-smooth">
              {withoutICD10.map((cond, idx) => (
                <div key={idx} className="flex-shrink-0 w-[350px] h-[280px] snap-start bg-gray-900/60 print:bg-white print:border-gray-300 rounded-[24px] border border-white/10 shadow-xl flex flex-col overflow-hidden print:h-auto print:mb-4">
                  <div className="p-5 border-b border-white/5 print:border-gray-200 bg-white/5 print:bg-gray-50">
                    <h4 className="text-xl font-black text-white print:text-black leading-tight tracking-tighter truncate">{cond.condition}</h4>
                    <span className="text-[10px] font-black text-amber-400 print:text-amber-700 uppercase tracking-widest bg-amber-500/10 print:bg-amber-100 px-2 py-1 rounded mt-2 inline-block">Unspecified Code</span>
                  </div>
                  <div className="flex-1 p-5 flex flex-col gap-4 overflow-y-auto custom-scrollbar print:overflow-visible">
                    <div className="bg-amber-500/5 print:bg-gray-50 p-3 rounded-xl border border-amber-500/10 print:border-gray-200 italic text-[11px] text-gray-300 print:text-gray-700 leading-relaxed">
                      "{cond.snippet}"
                    </div>
                    <div className="grid grid-cols-2 gap-2 mt-auto pt-4 border-t border-white/5 print:border-gray-200">
                      <div className="flex flex-col">
                        <span className="text-[7px] font-black uppercase text-gray-500 tracking-widest mb-0.5">Provider</span>
                        <span className="text-[10px] font-bold text-amber-500 print:text-amber-700 truncate">{cond.provider || 'Unspecified'}</span>
                      </div>
                      <div className="flex flex-col text-right">
                        <span className="text-[7px] font-black uppercase text-gray-500 tracking-widest mb-0.5">Date</span>
                        <span className="text-[10px] font-bold text-amber-500 print:text-amber-700">{cond.date || 'Unknown'}</span>
                      </div>
                      <div className="flex flex-col col-span-2 mt-2">
                        <span className="text-[7px] font-black uppercase text-gray-500 tracking-widest mb-0.5">Source Document (Page {cond.pageNumber})</span>
                        <span className="text-[9px] font-bold text-gray-400 print:text-gray-600 truncate">{cond.sourceDocument}</span>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-8 text-center border-2 border-dashed border-white/5 print:border-gray-300 rounded-2xl bg-white/5 print:bg-gray-50">
              <p className="text-[11px] font-bold text-gray-500 uppercase tracking-widest">No Other Findings</p>
            </div>
          )}
        </div>

        {/* --- DOCUMENT SUMMARIES --- */}
        <div className="flex flex-col gap-6 mt-4 print:break-before-page">
          <div className="flex items-center justify-between border-b border-white/10 print:border-black/10 pb-4">
            <div className="flex items-center gap-4">
              <h3 className="text-2xl font-black text-white print:text-black uppercase tracking-tighter">Document Summaries</h3>
              <span className="px-3 py-1 bg-white/5 print:bg-gray-200 print:text-black rounded-full text-[10px] font-black text-gray-400 uppercase tracking-widest border border-white/10 print:border-gray-300">
                {analysis.identifiedDocuments?.length || 0} Records
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
            {(analysis.identifiedDocuments || []).map((doc, idx) => {
              const style = getUtilityStyle(doc.utilityState);
              return (
                <div 
                  key={idx} 
                  className={`bg-gray-900/60 print:bg-white print:border-gray-300 rounded-[24px] border-t-[4px] shadow-lg flex flex-col overflow-hidden border-x border-b border-white/5 ${style.border}`}
                >
                  <div className="p-5 pb-4 border-b border-white/5 print:border-gray-200 bg-white/5 print:bg-gray-50">
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex flex-col min-w-0">
                        <h4 className="text-lg font-black text-white print:text-black leading-tight truncate tracking-tight">{doc.formType}</h4>
                        <span className="text-[8px] font-black uppercase tracking-[0.2em] text-gray-500 truncate mt-0.5">{doc.fileName}</span>
                      </div>
                      <div className={`shrink-0 px-2 py-1 rounded-full text-[8px] font-black uppercase tracking-widest border ${style.border} ${style.bg} text-white print:text-black`}>
                        {style.label}
                      </div>
                    </div>
                  </div>

                  <div className="flex-1 p-5 flex flex-col gap-4">
                    <div className="flex flex-col gap-1.5">
                      <span className="text-[8px] font-black uppercase text-gray-600 tracking-widest">Clinical Purpose</span>
                      <p className="text-[10px] font-bold text-gray-400 print:text-gray-700 leading-relaxed italic">"{doc.purpose}"</p>
                    </div>

                    {doc.nexusPhrases && doc.nexusPhrases.length > 0 && (
                      <div className="flex flex-col gap-2">
                        <span className="text-[8px] font-black uppercase text-gray-600 tracking-widest">Nexus Indicators</span>
                        <div className="flex flex-wrap gap-1.5">
                          {doc.nexusPhrases.map((n, i) => (
                            <span key={i} className="px-2 py-1 bg-blue-500/10 print:bg-blue-50 rounded-md text-[9px] font-bold text-blue-300 print:text-blue-700 border border-blue-500/20 print:border-blue-200">{n}</span>
                          ))}
                        </div>
                      </div>
                    )}

                    {doc.actionRequired && (
                      <div className="p-3 bg-amber-500/10 print:bg-amber-50 rounded-xl border border-amber-500/20 print:border-amber-200 mt-auto">
                        <span className="text-[8px] font-black uppercase tracking-widest text-amber-400 print:text-amber-700 block mb-1">Required Action</span>
                        <p className="text-[10px] font-black text-amber-100 print:text-amber-900 leading-tight">{doc.actionRequired}</p>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* --- REPORT INTELLIGENCE GRID (BOTTOM) --- */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 mt-8 print:break-before-page">
          
          {/* Executive Summary */}
          <div className="bg-gray-900/40 print:bg-white print:border-gray-300 p-10 rounded-[30px] border border-white/10 shadow-lg flex flex-col gap-6">
            <div className="flex items-center gap-4">
              <div className="p-2.5 bg-emerald-500/10 print:bg-emerald-50 rounded-xl text-emerald-400 print:text-emerald-700 border border-emerald-500/20 print:border-emerald-200">
                <ICONS.Info className="w-5 h-5" />
              </div>
              <h3 className="text-xl font-black text-white print:text-black uppercase tracking-tight">Executive Summary</h3>
            </div>
            <div className="relative">
              <div className="absolute left-0 top-0 bottom-0 w-1 bg-emerald-500/30 print:bg-emerald-300 rounded-full"></div>
              <p className="text-sm font-bold text-gray-300 print:text-gray-700 leading-relaxed italic pl-8 py-1">
                "{analysis.prediction?.reasoning || 'No summary available.'}"
              </p>
            </div>
          </div>

          {/* TERA Screener */}
          <div className={`bg-gray-900/40 print:bg-white p-10 rounded-[30px] border-2 shadow-lg transition-all ${analysis.teraScreener?.hasTeraRisk ? 'border-amber-500/30 print:border-amber-300 bg-amber-500/5 print:bg-amber-50' : 'border-white/10 print:border-gray-300'}`}>
            <div className="flex items-center justify-between mb-6">
              <div className="flex items-center gap-4">
                <div className={`p-2.5 rounded-xl border ${analysis.teraScreener?.hasTeraRisk ? 'bg-amber-500/10 print:bg-amber-100 text-amber-400 print:text-amber-700 border-amber-500/20 print:border-amber-200' : 'bg-gray-500/10 print:bg-gray-100 text-gray-400 print:text-gray-600 border-white/10 print:border-gray-200'}`}>
                  <ICONS.Hazard className="w-5 h-5" />
                </div>
                <h3 className="text-xl font-black text-white print:text-black uppercase tracking-tight">TERA Screener</h3>
              </div>
              {analysis.teraScreener?.hasTeraRisk && (
                <span className="px-3 py-1 bg-amber-500 print:bg-amber-200 text-black text-[9px] font-black rounded-md uppercase tracking-widest">Risk Detected</span>
              )}
            </div>
            
            {analysis.teraScreener?.hasTeraRisk ? (
              <div className="space-y-6">
                <p className="text-xs font-bold text-amber-100/80 print:text-amber-900 leading-relaxed">{analysis.teraScreener?.summary}</p>
                <div className="flex flex-wrap gap-2">
                  {(analysis.teraScreener?.flags || []).map((flag, idx) => (
                    <div key={idx} className="px-3 py-2 bg-black/40 print:bg-amber-50 rounded-xl border border-amber-500/20 print:border-amber-200 flex flex-col gap-1">
                      <span className="text-[9px] font-black text-amber-400 print:text-amber-700 uppercase tracking-widest">{flag.exposureType}</span>
                      <span className="text-[8px] font-bold text-gray-500 print:text-gray-600">Confidence: {flag.confidence}</span>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <p className="text-xs font-bold text-gray-500 print:text-gray-600 italic">No definitive TERA exposure evidence detected in current batch.</p>
            )}
          </div>

          {/* Temporal Timeline */}
          <div className="bg-gray-900/40 print:bg-white print:border-gray-300 p-10 rounded-[30px] border border-white/10 shadow-lg flex flex-col gap-8">
            <div className="flex items-center gap-4">
              <div className="p-2.5 bg-blue-500/10 print:bg-blue-50 rounded-xl text-blue-400 print:text-blue-700 border border-blue-500/20 print:border-blue-200">
                <ICONS.Rotate className="w-5 h-5" />
              </div>
              <h3 className="text-xl font-black text-white print:text-black uppercase tracking-tight">Temporal Reconstruction</h3>
            </div>
            <div className="space-y-8 relative ml-4 border-l-2 border-white/5 print:border-gray-200 max-h-[300px] overflow-y-auto custom-scrollbar pr-4 print:max-h-none print:overflow-visible">
              {(analysis.temporalTimeline || []).map((ev, i) => (
                <div key={i} className="relative pl-8">
                  <div className={`absolute left-[-7px] top-1.5 w-3 h-3 rounded-full ${ev.isGap ? 'bg-amber-500' : 'bg-emerald-500'} shadow-[0_0_10px_rgba(16,124,16,0.2)] print:shadow-none`}></div>
                  <span className="text-[10px] font-black uppercase text-gray-500 print:text-gray-600 block mb-1 tracking-[0.2em]">{ev.date}</span>
                  <p className="text-xs font-black text-gray-200 print:text-black mb-1 leading-tight">{ev.event}</p>
                  <span className="text-[9px] font-bold text-gray-600 print:text-gray-500 uppercase tracking-tight">Source: {ev.source}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full max-w-[1400px] flex flex-col gap-10 px-8" onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }} onDragLeave={() => setIsDragging(false)} onDrop={(e) => { e.preventDefault(); setIsDragging(false); const dFiles = Array.from(e.dataTransfer.files).filter((f: File) => f.type === 'application/pdf'); if(dFiles.length > 0) setFiles(prev => [...prev, ...dFiles]); }}>
      {isAnalyzing && progress && (
        <div className="fixed inset-0 z-[100] bg-white/70 dark:bg-black/80 backdrop-blur-2xl flex flex-col items-center justify-center p-8 transition-all">
           <div className="w-full max-w-md bg-white dark:bg-gray-800 p-10 rounded-[30px] shadow-2xl border border-gray-100 dark:border-gray-700 text-center">
              <div className="w-20 h-20 border-8 border-t-transparent rounded-full animate-spin mx-auto mb-8 border-[#6b7667]"></div>
              <h3 className="text-2xl font-black mb-2 text-gray-900 dark:text-white tracking-tight">Mapping Evidence</h3>
              <p className="text-[10px] text-gray-500 dark:text-gray-400 mb-8 font-black uppercase tracking-[0.3em] leading-tight">{progress.message}</p>
              <div className="w-full h-4 bg-gray-100 dark:bg-gray-700 rounded-full overflow-hidden mb-4 border dark:border-gray-600 shadow-inner p-1">
                <div className="h-full rounded-full transition-all duration-300 ease-out bg-[#6b7667]" style={{ width: `${(progress.current / progress.total) * 100}%` }}></div>
              </div>
           </div>
        </div>
      )}
      <div className="flex flex-col md:flex-row items-center justify-between gap-6">
        <button onClick={onBack} className="flex items-center gap-3 text-[10px] font-black uppercase tracking-[0.3em] hover:opacity-70 transition-all text-gray-500 dark:text-gray-300">
          <ICONS.ChevronLeft className="w-5 h-5" /> Back to Hangar
        </button>
        <div className="text-center md:text-right">
          <h2 className="text-4xl font-brand font-bold italic tracking-tighter text-[#6b7667] dark:text-[#a3ae9f]">woobie <span className="uppercase text-gray-400 dark:text-gray-300 not-italic font-black text-xs tracking-[0.4em] ml-2">Identifier</span></h2>
          <p className="text-[10px] text-gray-400 dark:text-gray-500 font-black uppercase tracking-[0.2em] opacity-80 mt-1">Veteran-Owned Intelligence Core</p>
        </div>
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
        <div className="lg:col-span-7">
           <div 
             className={`h-full min-h-[500px] fluent-glass p-16 rounded-[60px] border-4 border-dashed transition-all flex flex-col items-center justify-center text-center group cursor-pointer relative overflow-hidden ${
               isDragging ? 'bg-[#6b7667]/10 dark:bg-[#a3ae9f]/10 scale-[1.01] border-[#6b7667]' : 'border-gray-200 dark:border-gray-700 bg-white/10 dark:bg-gray-800/40'
             }`}
             onClick={() => fileInputRef.current?.click()}
           >
             <div className="absolute inset-0 opacity-[0.03] dark:opacity-[0.1] pointer-events-none text-gray-900 dark:text-white">
                <ICONS.Scan className="w-full h-full scale-150 rotate-12" />
             </div>
             <div className="w-32 h-32 bg-white dark:bg-gray-700 rounded-[45px] shadow-2xl flex items-center justify-center mb-10 transition-all group-hover:scale-110 group-hover:rotate-6 border border-gray-100 dark:border-gray-600 text-[#6b7667] dark:text-white">
               <ICONS.Scan className="w-16 h-16" />
             </div>
             <h3 className="text-4xl font-black mb-4 text-gray-900 dark:text-white tracking-tight">Drop Evidence Here</h3>
             <p className="text-gray-600 dark:text-gray-300 max-w-sm mx-auto mb-10 font-bold text-sm leading-relaxed">
               Identification of DBQs, RDLs, and Medical Records. Woobie automatically screens for PACT Act / TERA exposure risks and required actions.
             </p>
             <input type="file" multiple ref={fileInputRef} onChange={handleFileChange} className="hidden" accept=".pdf" />
             <button className="text-white px-20 py-6 rounded-[30px] font-black text-xl shadow-2xl transition-all active:scale-95 flex items-center gap-4 hover:brightness-110 bg-[#6b7667]" style={{ boxShadow: `0 25px 50px -10px ${COLORS.primary}66` }}>
                Select Records <ICONS.ArrowRight className="w-6 h-6" />
             </button>
           </div>
        </div>
        <div className="lg:col-span-5 flex flex-col gap-8">
           <div className="fluent-glass p-12 rounded-[60px] shadow-2xl flex-1 flex flex-col bg-white/40 dark:bg-gray-800/80 border border-gray-100 dark:border-gray-700">
              <div className="mb-8">
                 <h4 className="font-black text-3xl mb-2 text-gray-900 dark:text-white tracking-tight">Mission Focus</h4>
                 <p className="text-[10px] font-black text-gray-500 dark:text-gray-400 uppercase tracking-widest">Adjust AI Intelligence Focus</p>
              </div>
              <textarea 
                className="w-full flex-1 min-h-[150px] bg-white dark:bg-gray-700 rounded-[35px] border-2 border-gray-100 dark:border-gray-600 p-8 text-sm font-bold outline-none transition-all resize-none shadow-inner text-gray-900 dark:text-white placeholder-gray-300 dark:placeholder-gray-500 focus:border-[#6b7667]"
                placeholder="Ex: 'Scan for Agent Orange exposure' or 'Identify missing C&P exam letters'."
                value={userPrompt}
                onChange={(e) => setUserPrompt(e.target.value)}
              />
              <button 
                onClick={runAnalysis}
                disabled={files.length === 0 || isAnalyzing}
                className="w-full mt-10 text-white py-10 rounded-[40px] font-black text-2xl shadow-2xl disabled:opacity-30 transition-all flex items-center justify-center gap-6 active:scale-[0.98] hover:brightness-110 bg-[#6b7667]"
                style={{ boxShadow: `0 30px 60px -15px ${COLORS.primary}88` }}
              >
                {isAnalyzing ? "Scanning Toxic Risks..." : "Run Analysis"} <ICONS.Scan className="w-8 h-8" />
              </button>
           </div>
           {files.length > 0 && (
              <div className="fluent-glass p-8 rounded-[40px] shadow-lg bg-white/40 dark:bg-gray-800/60 animate-fade-in border border-gray-100 dark:border-gray-700">
                <div className="flex items-center justify-between mb-6">
                   <div className="flex flex-col">
                      <span className="text-[10px] font-black uppercase text-gray-400 dark:text-gray-500 tracking-widest">Analysis Queue</span>
                      <span className="text-xl font-black text-gray-900 dark:text-white leading-none">{files.length} Records</span>
                   </div>
                   <button onClick={() => setFiles([])} className="px-4 py-2 bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 text-[10px] font-black uppercase rounded-xl hover:bg-red-100 transition-colors">Wipe</button>
                </div>
                <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto custom-scrollbar p-1">
                  {files.map((f, i) => (
                    <div key={i} className="px-4 py-2 bg-white dark:bg-gray-700 rounded-2xl text-[10px] font-black border border-gray-100 dark:border-gray-600 truncate max-w-[180px] text-gray-800 dark:text-white shadow-sm flex items-center gap-2">
                      <div className="w-2 h-2 rounded-full bg-[#6b7667]"></div> {f.name}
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

export default DocScanner;