import React, { useState, useRef, useEffect } from 'react';
import { ICONS, COLORS } from '../constants';
import { RDLAnalysis } from '../types';
import { analyzeRDL } from '../services/geminiService';
import { createWorker } from 'tesseract.js';

declare const pdfjsLib: any;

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

interface RDLAnalyzerProps {
  onBack: () => void;
  onToast: (msg: string, type?: 'info' | 'success' | 'error') => void;
}

const RDLAnalyzer: React.FC<RDLAnalyzerProps> = ({ onBack, onToast }) => {
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysis, setAnalysis] = useState<RDLAnalysis | null>(null);
  const [progress, setProgress] = useState<number>(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (typeof pdfjsLib !== 'undefined') {
      pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    }
  }, []);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      await processRDL(file);
    }
  };

  const extractTextFromPDF = async (file: File): Promise<string> => {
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
    
    let worker: any = null;
    let ocrPagesProcessed = 0;

    for (let i = 1; i <= pdf.numPages; i++) {
      setProgress(Math.round((i / pdf.numPages) * 50)); // First 50% is extraction
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const pageText = content.items.map((item: any) => item.str).join(" ");
      
      if (pageText.trim().length < 50) {
        if (!worker) {
          worker = await createWorker('eng');
        }
        const viewport = page.getViewport({ scale: 1.5 });
        const canvas = document.createElement('canvas');
        const context = canvas.getContext('2d');
        canvas.height = viewport.height;
        canvas.width = viewport.width;
        await page.render({ canvasContext: context!, viewport }).promise;
        
        const { data: { text } } = await worker.recognize(canvas);
        fullText += `[PAGE ${i}]\n${text}\n`;
        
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

      page.cleanup();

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

    try {
      await saveToCache(fileId, fullText);
    } catch (e) {
      console.warn("Cache write failed", e);
    }

    return fullText;
  };

  const processRDL = async (file: File) => {
    setIsAnalyzing(true);
    setProgress(0);
    onToast("Starting Decision Decoding...", "info");

    try {
      let text = "";
      if (file.type === 'application/pdf') {
        text = await extractTextFromPDF(file);
      } else if (file.type.startsWith('image/')) {
        const worker = await createWorker('eng');
        const result = await worker.recognize(file);
        text = result.data.text;
        await worker.terminate();
        setProgress(50);
      } else {
        text = await file.text();
        setProgress(50);
      }

      if (!text.trim()) {
        throw new Error("No text could be extracted from the document.");
      }

      setProgress(75); // AI processing phase
      const result = await analyzeRDL(text);
      setAnalysis(result);
      setProgress(100);
      onToast("Decision Decoded successfully!", "success");
    } catch (err: any) {
      console.error(err);
      onToast(err.message || "Analysis failed.", "error");
    } finally {
      setIsAnalyzing(false);
      setProgress(0);
    }
  };

  return (
    <div className="w-full max-w-6xl animate-fade-in flex flex-col gap-10">
      <div className="flex flex-col md:flex-row items-center justify-between gap-6">
        <button onClick={onBack} className="flex items-center gap-3 text-[10px] font-black uppercase tracking-[0.3em] hover:opacity-70 transition-all text-gray-500 dark:text-gray-300">
          <ICONS.ChevronLeft className="w-5 h-5" /> Back to Hangar
        </button>
        <div className="text-center md:text-right">
          <h2 className="text-4xl font-brand font-bold italic tracking-tighter text-indigo-600 dark:text-indigo-400">woobie <span className="uppercase text-gray-400 dark:text-gray-300 not-italic font-black text-xs tracking-[0.4em] ml-2">Decoder</span></h2>
          <p className="text-[10px] text-gray-400 dark:text-gray-500 font-black uppercase tracking-[0.2em] opacity-80 mt-1">VA Rating Decision Letter Analysis</p>
        </div>
      </div>

      {!analysis ? (
        <div 
          className="fluent-glass p-20 rounded-[60px] border-4 border-dashed border-gray-200 dark:border-gray-700 flex flex-col items-center justify-center text-center group cursor-pointer hover:border-indigo-500 transition-all"
          onClick={() => fileInputRef.current?.click()}
        >
          <div className="w-32 h-32 bg-white dark:bg-gray-700 rounded-[45px] shadow-2xl flex items-center justify-center mb-10 transition-all group-hover:scale-110 group-hover:-rotate-6 border border-gray-100 dark:border-gray-600 text-indigo-600 dark:text-indigo-400">
            <ICONS.Gavel className="w-16 h-16" />
          </div>
          <h3 className="text-4xl font-black mb-4 text-gray-900 dark:text-white tracking-tight">Upload Decision Letter</h3>
          <p className="text-gray-600 dark:text-gray-300 max-w-sm mx-auto mb-10 font-bold text-sm leading-relaxed">
            Upload your VA Rating Decision Letter (PDF or Image) to deconstruct the reasoning and identify actionable gaps.
          </p>
          <input type="file" ref={fileInputRef} onChange={handleFileChange} className="hidden" accept=".pdf,.jpg,.jpeg,.png,.txt" />
          
          {isAnalyzing ? (
            <div className="w-full max-w-md">
              <div className="h-2 bg-gray-100 dark:bg-gray-800 rounded-full overflow-hidden mb-2">
                <div className="h-full bg-indigo-600 transition-all duration-300" style={{ width: `${progress}%` }}></div>
              </div>
              <p className="text-[10px] font-black uppercase tracking-widest text-indigo-600">Decoding: {progress}%</p>
            </div>
          ) : (
            <button className="text-white px-20 py-6 rounded-[30px] font-black text-xl shadow-2xl transition-all active:scale-95 flex items-center gap-4 hover:brightness-110 bg-indigo-600">
              Start Decoding <ICONS.ArrowRight className="w-6 h-6" />
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 animate-fade-in">
          <div className="lg:col-span-8 flex flex-col gap-8">
            <div className="fluent-glass p-10 rounded-[50px] shadow-xl bg-white/40 dark:bg-gray-800/40 border border-gray-100 dark:border-gray-700">
              <div className="flex items-center justify-between mb-8">
                <h4 className="text-2xl font-black text-gray-900 dark:text-white tracking-tight">Decoded Conditions</h4>
                <div className="flex items-center gap-3">
                  <button onClick={() => window.print()} className="px-4 py-1.5 rounded-full bg-indigo-500/10 border border-indigo-500/20 hover:bg-indigo-500/20 transition-colors cursor-pointer flex items-center gap-1 text-[10px] font-black uppercase tracking-widest text-indigo-600 dark:text-indigo-400">
                    <ICONS.Save className="w-3 h-3" /> Print
                  </button>
                  <div className="px-4 py-1.5 rounded-full bg-indigo-50 dark:bg-indigo-900/20 border border-indigo-100 dark:border-indigo-800">
                    <span className="text-[10px] font-black uppercase tracking-widest text-indigo-600 dark:text-indigo-400">{analysis.conditions.length} Items Found</span>
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-6">
                {analysis.conditions.map((cond, idx) => (
                  <div key={idx} className="p-8 rounded-[40px] bg-white dark:bg-gray-800 shadow-sm border border-gray-100 dark:border-gray-700">
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
                      <div className="flex flex-col">
                        <h5 className="text-xl font-black text-gray-900 dark:text-white">{cond.name}</h5>
                        <div className="flex items-center gap-3 mt-1">
                          {cond.ratingPercentage && (
                            <span className="text-xs font-bold text-indigo-600 dark:text-indigo-400">{cond.ratingPercentage} Rating</span>
                          )}
                          {cond.effectiveDate && (
                            <span className="text-[10px] font-black uppercase tracking-widest text-gray-400">Eff: {cond.effectiveDate}</span>
                          )}
                        </div>
                      </div>
                      <div className={`px-6 py-2 rounded-2xl font-black text-xs uppercase tracking-widest ${
                        cond.status === 'Granted' ? 'bg-emerald-500/10 text-emerald-600 border border-emerald-500/20' :
                        cond.status === 'Denied' ? 'bg-rose-500/10 text-rose-600 border border-rose-500/20' :
                        'bg-amber-500/10 text-amber-600 border border-amber-500/20'
                      }`}>
                        {cond.status}
                      </div>
                    </div>

                    <div className="space-y-6">
                      <div>
                        <p className="text-[10px] font-black uppercase tracking-widest text-gray-400 mb-2">VA Reasoning</p>
                        <p className="text-sm text-gray-600 dark:text-gray-300 leading-relaxed font-medium italic border-l-4 border-indigo-500 pl-4 py-1 bg-indigo-50/30 dark:bg-indigo-900/10 rounded-r-xl">
                          "{cond.vaReasoning}"
                        </p>
                      </div>

                      {cond.favorableFindings.length > 0 && (
                        <div>
                          <p className="text-[10px] font-black uppercase tracking-widest text-emerald-600 mb-2">Favorable Findings</p>
                          <ul className="grid grid-cols-1 md:grid-cols-2 gap-2">
                            {cond.favorableFindings.map((find, fidx) => (
                              <li key={fidx} className="flex items-start gap-2 text-xs text-gray-600 dark:text-gray-300 bg-emerald-50/30 dark:bg-emerald-900/10 p-3 rounded-2xl border border-emerald-100/50 dark:border-emerald-800/50">
                                <div className="w-1.5 h-1.5 rounded-full bg-emerald-500 mt-1.5 shrink-0"></div>
                                <span>{find}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="lg:col-span-4 flex flex-col gap-8">
            <div className="fluent-glass p-10 rounded-[50px] shadow-xl bg-white/40 dark:bg-gray-800/40 border border-gray-100 dark:border-gray-700">
               <h4 className="text-xl font-black mb-6 text-gray-900 dark:text-white tracking-tight">Actionable Gaps</h4>
               {analysis.actionableGaps.length > 0 ? (
                 <div className="flex flex-col gap-4">
                   {analysis.actionableGaps.map((gap, gidx) => (
                     <div key={gidx} className="p-5 rounded-3xl bg-rose-500/5 border border-rose-500/10 flex items-start gap-4">
                        <ICONS.Hazard className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
                        <p className="text-xs font-bold text-rose-700 dark:text-rose-400 leading-relaxed">{gap}</p>
                     </div>
                   ))}
                 </div>
               ) : (
                 <p className="text-sm text-gray-500 italic">No actionable gaps identified.</p>
               )}
            </div>

            <div className="fluent-glass p-10 rounded-[50px] shadow-xl bg-white/40 dark:bg-gray-800/40 border border-gray-100 dark:border-gray-700">
               <h4 className="text-xl font-black mb-6 text-gray-900 dark:text-white tracking-tight">TERA Decision</h4>
               <div className={`p-6 rounded-[35px] border flex flex-col gap-4 ${analysis.teraDecisions.exposureAcknowledged ? 'bg-emerald-500/5 border-emerald-500/10' : 'bg-gray-500/5 border-gray-500/10'}`}>
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black uppercase tracking-widest text-gray-400">Exposure Acknowledged</span>
                    <span className={`text-xs font-black ${analysis.teraDecisions.exposureAcknowledged ? 'text-emerald-600' : 'text-gray-500'}`}>
                      {analysis.teraDecisions.exposureAcknowledged ? 'YES' : 'NO'}
                    </span>
                  </div>
                  {analysis.teraDecisions.concededHazards.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {analysis.teraDecisions.concededHazards.map((h, hidx) => (
                        <span key={hidx} className="px-3 py-1 rounded-full bg-emerald-500/10 text-emerald-600 text-[9px] font-black uppercase tracking-widest border border-emerald-500/20">{h}</span>
                      ))}
                    </div>
                  )}
                  <p className="text-xs text-gray-600 dark:text-gray-400 italic leading-relaxed">"{analysis.teraDecisions.teraReasoning}"</p>
               </div>
            </div>

            <button 
              onClick={() => setAnalysis(null)}
              className="w-full py-6 rounded-[30px] bg-white dark:bg-gray-800 text-gray-900 dark:text-white font-black text-sm shadow-xl border border-gray-100 dark:border-gray-700 hover:bg-gray-50 transition-all"
            >
              Decode Another Letter
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default RDLAnalyzer;
