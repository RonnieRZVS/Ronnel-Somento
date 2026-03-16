import React from 'react';
import { AppMode } from '../types';
import { ICONS, COLORS } from '../constants';

interface LandingScreenProps {
  onSelectMode: (mode: AppMode) => void;
}

const LandingScreen: React.FC<LandingScreenProps> = ({ onSelectMode }) => {
  return (
    <div className="max-w-7xl w-full mt-6 md:mt-12 text-center animate-fade-in flex flex-col items-center relative">
      {/* Background Watermark */}
      <div className="absolute top-0 left-1/2 -translate-x-1/2 -translate-y-1/4 opacity-[0.02] dark:opacity-[0.03] pointer-events-none z-0">
        <ICONS.Logo className="w-[800px] h-[800px] rotate-12" />
      </div>

      <div className="mb-14 flex flex-col items-center group relative z-10">
        <ICONS.Logo className="h-40 w-auto shadow-2xl group-hover:rotate-6 transition-all duration-700 mb-8" />
        <div className="flex flex-col items-center">
          <h1 className="font-brand text-7xl md:text-8xl font-bold tracking-tighter mb-1 text-[#4a5247] dark:text-[#a3ae9f]">woobie</h1>
          <h2 className="text-xs md:text-sm font-black tracking-[0.5em] uppercase text-slate-400 dark:text-slate-500 mb-8">ClaimPilot</h2>
        </div>
        <p className="text-lg md:text-xl text-slate-600 dark:text-slate-300 max-w-2xl mx-auto font-medium leading-relaxed px-4">
          The private, offline-first companion for veterans. Transform documents. Strengthen claims. Securing Maximum VA Benefits for Those Who Served.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 px-4 w-full">
        {/* PDF Workshop Card */}
        <button 
          onClick={() => onSelectMode(AppMode.PDF_TOOLKIT)}
          className="group relative p-8 rounded-[3rem] fluent-glass border border-slate-200 dark:border-white/10 hover:border-[#6b7667]/30 dark:hover:border-white/20 hover:shadow-[0_20px_50px_rgba(0,0,0,0.3)] transition-all duration-500 text-left overflow-hidden bg-white/60 dark:bg-white/[0.03]"
        >
          <div className="absolute top-0 right-0 p-8 opacity-[0.03] dark:opacity-[0.05] transform group-hover:scale-110 group-hover:-rotate-6 transition-transform text-red-900 dark:text-red-400 pointer-events-none">
            <ICONS.Pdf className="w-44 h-44" />
          </div>
          <div className="relative z-10">
            <div className="flex items-center justify-between mb-6">
              <div className="w-14 h-14 bg-white dark:bg-slate-800 rounded-2xl flex items-center justify-center shadow-sm border border-slate-100 dark:border-white/10 text-red-600 dark:text-red-400">
                <ICONS.Pdf className="w-7 h-7" />
              </div>
              <div className="px-3 py-1 bg-emerald-500/10 border border-emerald-500/20 rounded-full">
                <span className="text-[8px] font-black text-emerald-600 dark:text-emerald-400 uppercase tracking-widest">100% Offline</span>
              </div>
            </div>
            <h2 className="text-lg font-bold mb-3 text-slate-900 dark:text-white">PDF Workshop</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-8 leading-relaxed font-medium h-12 overflow-hidden">
              Merge, Rotate, and Split documents. The essential toolkit for submission.
            </p>
            <div className="flex items-center font-bold text-[10px] gap-2 group-hover:translate-x-1 transition-transform text-red-600 dark:text-red-400 uppercase tracking-widest">
              Launch <ICONS.ArrowRight className="w-4 h-4" />
            </div>
          </div>
        </button>

        {/* Evidence Map Card */}
        <button 
          onClick={() => onSelectMode(AppMode.DOC_SCANNER)}
          className="group relative p-8 rounded-[3rem] fluent-glass border border-slate-200 dark:border-white/10 hover:border-[#6b7667]/30 dark:hover:border-white/20 hover:shadow-[0_20px_50px_rgba(0,0,0,0.3)] transition-all duration-500 text-left overflow-hidden bg-white/60 dark:bg-white/[0.03]"
        >
          <div className="absolute top-0 right-0 p-8 opacity-[0.03] dark:opacity-[0.05] transform group-hover:scale-110 group-hover:rotate-6 transition-transform text-slate-900 dark:text-white pointer-events-none">
            <ICONS.Scan className="w-44 h-44" />
          </div>
          <div className="relative z-10">
            <div className="flex items-center justify-between mb-6">
              <div className="w-14 h-14 bg-white dark:bg-slate-800 rounded-2xl flex items-center justify-center shadow-sm border border-slate-100 dark:border-white/10 text-[#6b7667] dark:text-white">
                <ICONS.Scan className="w-7 h-7" />
              </div>
              <div className="px-3 py-1 bg-blue-500/10 border border-blue-500/20 rounded-full">
                <span className="text-[8px] font-black text-blue-600 dark:text-blue-400 uppercase tracking-widest">AI Hybrid</span>
              </div>
            </div>
            <h2 className="text-lg font-bold mb-3 text-slate-900 dark:text-white">Evidence Map</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-8 leading-relaxed font-medium h-12 overflow-hidden">
              Reconstruct claim timelines and identify gaps using AI intelligence.
            </p>
            <div className="flex items-center font-bold text-[10px] gap-2 group-hover:translate-x-1 transition-transform text-[#6b7667] dark:text-[#a3ae9f] uppercase tracking-widest">
              Analyze <ICONS.ArrowRight className="w-4 h-4" />
            </div>
          </div>
        </button>

        {/* Decision Decoder Card */}
        <button 
          onClick={() => onSelectMode(AppMode.RDL_ANALYZER)}
          className="group relative p-8 rounded-[3rem] fluent-glass border border-slate-200 dark:border-white/10 hover:border-[#6b7667]/30 dark:hover:border-white/20 hover:shadow-[0_20px_50px_rgba(0,0,0,0.3)] transition-all duration-500 text-left overflow-hidden bg-white/60 dark:bg-white/[0.03]"
        >
          <div className="absolute top-0 right-0 p-8 opacity-[0.03] dark:opacity-[0.05] transform group-hover:scale-110 group-hover:rotate-6 transition-transform text-[#6b7667] dark:text-[#a3ae9f] pointer-events-none">
            <ICONS.Gavel className="w-44 h-44" />
          </div>
          <div className="relative z-10">
            <div className="flex items-center justify-between mb-6">
              <div className="w-14 h-14 bg-white dark:bg-slate-800 rounded-2xl flex items-center justify-center shadow-sm border border-slate-100 dark:border-white/10 text-[#6b7667] dark:text-[#a3ae9f]">
                <ICONS.Gavel className="w-7 h-7" />
              </div>
              <div className="px-3 py-1 bg-blue-500/10 border border-blue-500/20 rounded-full">
                <span className="text-[8px] font-black text-blue-600 dark:text-blue-400 uppercase tracking-widest">AI Hybrid</span>
              </div>
            </div>
            <h2 className="text-lg font-bold mb-3 text-slate-900 dark:text-white">Decision Decoder</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-8 leading-relaxed font-medium h-12 overflow-hidden">
              Deconstruct VA Rating Decisions. Map denials, grants, and evidence sources.
            </p>
            <div className="flex items-center font-bold text-[10px] gap-2 group-hover:translate-x-1 transition-transform text-[#6b7667] dark:text-[#a3ae9f] uppercase tracking-widest">
              Decode <ICONS.ArrowRight className="w-4 h-4" />
            </div>
          </div>
        </button>

        {/* File Switch Card */}
        <button 
          onClick={() => onSelectMode(AppMode.FILE_SWITCH)}
          className="group relative p-8 rounded-[3rem] fluent-glass border border-slate-200 dark:border-white/10 hover:border-indigo-500/30 dark:hover:border-white/20 hover:shadow-[0_20px_50px_rgba(0,0,0,0.3)] transition-all duration-500 text-left overflow-hidden bg-white/60 dark:bg-white/[0.03]"
        >
          <div className="absolute top-0 right-0 p-8 opacity-[0.03] dark:opacity-[0.05] transform group-hover:scale-110 group-hover:-rotate-6 transition-transform text-indigo-900 dark:text-indigo-400 pointer-events-none">
            <ICONS.Switch className="w-44 h-44" />
          </div>
          <div className="relative z-10">
            <div className="flex items-center justify-between mb-6">
              <div className="w-14 h-14 bg-white dark:bg-slate-800 rounded-2xl flex items-center justify-center shadow-sm border border-slate-100 dark:border-white/10 text-indigo-600 dark:text-indigo-400">
                <ICONS.Switch className="w-7 h-7" />
              </div>
              <div className="px-3 py-1 bg-emerald-500/10 border border-emerald-500/20 rounded-full">
                <span className="text-[8px] font-black text-emerald-600 dark:text-emerald-400 uppercase tracking-widest">100% Offline</span>
              </div>
            </div>
            <h2 className="text-lg font-bold mb-3 text-slate-900 dark:text-white">File Switch</h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mb-8 leading-relaxed font-medium h-12 overflow-hidden">
              Individual file converter. Transform images, Word, and Text to PDF.
            </p>
            <div className="flex items-center font-bold text-[10px] gap-2 group-hover:translate-x-1 transition-transform text-indigo-600 dark:text-indigo-400 uppercase tracking-widest">
              Convert <ICONS.ArrowRight className="w-4 h-4" />
            </div>
          </div>
        </button>
      </div>

      <footer className="mt-20 text-[10px] text-slate-400 dark:text-slate-500 font-bold uppercase tracking-[0.3em] flex flex-col items-center gap-2 pb-16">
        <p>Copyright © Woobie 2026</p>
        <p className="opacity-70 tracking-normal font-semibold normal-case">Built and Designed by RZ Virtual Services</p>
      </footer>

      <style dangerouslySetInnerHTML={{ __html: `
        @keyframes fade-in {
          0% { opacity: 0; transform: translateY(15px); }
          100% { opacity: 1; transform: translateY(0); }
        }
        .animate-fade-in {
          animation: fade-in 0.8s cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
      `}} />
    </div>
  );
};

export default LandingScreen;