import React, { useState, useEffect } from 'react';
import { AppMode, ToastMessage } from './types';
import { ICONS, COLORS } from './constants';
import LandingScreen from './components/LandingScreen';
import DocScanner from './components/ModeB_DocScanner';
import FileSwitch from './components/ModeC_FileSwitch';
import PDFToolkit from './components/ModeA_PDFToolkit';
import RDLAnalyzer from './components/ModeD_RDLAnalyzer';

const App: React.FC = () => {
  const [mode, setMode] = useState<AppMode>(AppMode.LANDING);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [hasKey, setHasKey] = useState<boolean>(true);

  useEffect(() => {
    document.documentElement.classList.add('dark');
    
    // Check for API key selection if on aistudio platform
    const checkKey = async () => {
      try {
        if (window.aistudio && typeof window.aistudio.hasSelectedApiKey === 'function') {
          const selected = await window.aistudio.hasSelectedApiKey();
          setHasKey(selected);
        }
      } catch (e) {
        console.error("Error checking API key:", e);
      }
    };
    checkKey();
  }, []);

  const handleOpenKeyDialog = async () => {
    try {
      if (window.aistudio && typeof window.aistudio.openSelectKey === 'function') {
        await window.aistudio.openSelectKey();
        setHasKey(true); // Assume success to mitigate race condition
      }
    } catch (e) {
      console.error("Error opening key dialog:", e);
    }
  };

  const addToast = (text: string, type: ToastMessage['type'] = 'info') => {
    const id = Math.random().toString(36).substr(2, 9);
    setToasts(prev => [...prev, { id, text, type }]);
    setTimeout(() => {
      setToasts(prev => prev.filter(t => t.id !== id));
    }, 4000);
  };

  const renderContent = () => {
    switch (mode) {
      case AppMode.PDF_TOOLKIT:
        return <PDFToolkit onBack={() => setMode(AppMode.LANDING)} onToast={addToast} />;
      case AppMode.DOC_SCANNER:
        return <DocScanner onBack={() => setMode(AppMode.LANDING)} onToast={addToast} />;
      case AppMode.FILE_SWITCH:
        return <FileSwitch onBack={() => setMode(AppMode.LANDING)} onToast={addToast} />;
      case AppMode.RDL_ANALYZER:
        return <RDLAnalyzer onBack={() => setMode(AppMode.LANDING)} onToast={addToast} />;
      default:
        return <LandingScreen onSelectMode={setMode} />;
    }
  };

  return (
    <div className="min-h-screen flex flex-col relative overflow-hidden bg-[#121212] text-slate-50 transition-colors duration-500">
      <div className="fixed inset-0 pointer-events-none opacity-20 transition-opacity duration-700">
        <div className="absolute top-[-15%] left-[-10%] w-[50%] h-[50%] blur-[150px] rounded-full bg-[#6b7667]"></div>
        <div className="absolute bottom-[-15%] right-[-10%] w-[50%] h-[50%] blur-[150px] rounded-full bg-[#8a9686]"></div>
      </div>

      <header className="h-20 flex items-center justify-between px-8 z-50 fluent-glass sticky top-0 border-b border-white/10 shadow-sm">
        <div className="flex items-center gap-4 cursor-pointer group" onClick={() => setMode(AppMode.LANDING)}>
          <ICONS.Logo className="h-[40px] w-auto shadow-lg transition-transform group-hover:scale-105" />
          <div className="flex flex-col">
            <span className="font-brand font-bold text-3xl tracking-tight leading-none text-[#a3ae9f]">woobie</span>
            <span className="text-[9px] uppercase font-black tracking-[0.4em] text-slate-500 mt-0.5">ClaimPilot</span>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/20">
            <div className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></div>
            <span className="text-[9px] font-black uppercase tracking-widest text-emerald-500">Secure Offline Enclave</span>
          </div>
          {mode !== AppMode.LANDING && (
             <button onClick={() => setMode(AppMode.LANDING)} className="text-[10px] font-black uppercase tracking-widest px-6 py-2.5 rounded-xl bg-white text-slate-900 hover:opacity-90 transition-all shadow-md">Exit</button>
          )}
        </div>
      </header>

      <main className="flex-1 flex flex-col items-center relative z-10 p-4 md:p-10 overflow-y-auto">
        {!hasKey && mode !== AppMode.LANDING && (
          <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/80 backdrop-blur-xl p-6">
            <div className="max-w-md w-full fluent-glass p-10 rounded-[32px] border border-white/10 text-center shadow-2xl">
              <div className="w-20 h-20 rounded-full bg-emerald-500/20 flex items-center justify-center mx-auto mb-6">
                <ICONS.Info className="w-10 h-10 text-emerald-500" />
              </div>
              <h2 className="text-2xl font-brand font-bold mb-4">API Key Required</h2>
              <p className="text-slate-400 mb-8 text-sm leading-relaxed">
                To use the AI-powered analysis features, you must select a Gemini API key from a paid Google Cloud project.
              </p>
              <div className="flex flex-col gap-4">
                <button 
                  onClick={handleOpenKeyDialog}
                  className="w-full py-4 rounded-2xl bg-emerald-500 text-white font-black uppercase tracking-widest hover:bg-emerald-400 transition-all shadow-lg shadow-emerald-500/20"
                >
                  Select API Key
                </button>
                <a 
                  href="https://ai.google.dev/gemini-api/docs/billing" 
                  target="_blank" 
                  rel="noopener noreferrer"
                  className="text-[10px] text-slate-500 uppercase tracking-widest hover:text-white transition-colors"
                >
                  Learn about billing & keys
                </a>
              </div>
            </div>
          </div>
        )}
        {renderContent()}
      </main>

      <div className="fixed bottom-6 right-6 flex flex-col gap-3 z-[100]">
        {toasts.map(toast => (
          <div key={toast.id} className={`px-6 py-3 rounded-2xl shadow-2xl fluent-glass border-l-4 transform animate-bounce-in flex items-center gap-3 ${toast.type === 'success' ? 'border-emerald-500' : toast.type === 'error' ? 'border-rose-500' : 'border-[#6b7667]'}`}>
            <ICONS.Info className={`w-5 h-5 ${toast.type === 'success' ? 'text-emerald-500' : toast.type === 'error' ? 'text-rose-500' : 'text-[#a3ae9f]'}`} />
            <span className="text-sm font-bold text-white">{toast.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

export default App;