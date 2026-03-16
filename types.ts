export enum AppMode {
  LANDING = 'LANDING',
  DOC_SCANNER = 'DOC_SCANNER',
  FILE_SWITCH = 'FILE_SWITCH',
  PDF_TOOLKIT = 'PDF_TOOLKIT',
  RDL_ANALYZER = 'RDL_ANALYZER'
}

export type UtilityState = 
  | 'Primary Utility'
  | 'Conditional Utility'
  | 'Redundant Utility'
  | 'Administrative Utility'
  | 'Null Utility';

export interface PDFPageMeta {
  id: string;
  sourceFileId: string;
  sourcePageIndex: number;
  rotation: number;
  isDeleted: boolean;
  thumbnailUrl: string;
}

export interface TERAFlag {
  exposureType: string;
  evidenceSource: string;
  confidence: 'High' | 'Medium' | 'Low';
  description: string;
}

export interface FlaggedDiagnosis {
  condition: string;
  icd10Code?: string;
  snippet: string;
  pageNumber: number;
  provider?: string;
  date?: string;
  confidence: 'High' | 'Medium' | 'Low';
}

export interface DocumentIdentification {
  fileName: string;
  formType: string;
  purpose: string;
  actionRequired?: string;
  utilityState: UtilityState;
  flaggedDiagnoses: FlaggedDiagnosis[];
  medicalProviders: string[];
  nexusPhrases: string[];
}

export interface HallucinationCheck {
  fidelityScore: number;
  isClean: boolean;
  flaggedInferences: string[];
}

// --- RDL Specific Types ---
export interface RDLCondition {
  name: string;
  status: 'Granted' | 'Denied' | 'Deferred' | 'Rerouted';
  ratingPercentage?: string;
  effectiveDate?: string;
  vaReasoning: string; // The "Why" from the RDL
  favorableFindings: string[];
  evidenceUsed: Array<{
    description: string;
    provider?: string;
    date?: string;
  }>;
}

export interface RDLAnalysis {
  conditions: RDLCondition[];
  teraDecisions: {
    exposureAcknowledged: boolean;
    concededHazards: string[];
    teraReasoning: string;
  };
  overallEvidenceList: Array<{
    documentName: string;
    date: string;
    provider?: string;
  }>;
  actionableGaps: string[]; // Missing items or rebuttal points
  hallucinationCheck: HallucinationCheck;
}

export interface InServiceTrigger {
  date: string;
  event: string;
  mosEnvironment?: string;
  vaContext: string;
}

export interface ClaimAnalysis {
  identifiedDocuments: DocumentIdentification[];
  clinicalMarkers: {
    icd10Codes: Array<{ code: string; description: string }>;
    medications: Array<{ name: string; correlatedCondition: string }>;
    nexusIndicators: string[];
  };
  teraScreener: {
    flags: TERAFlag[];
    hasTeraRisk: boolean;
    summary: string;
  };
  temporalTimeline: Array<{
    date: string;
    event: string;
    source: string;
    isGap?: boolean;
  }>;
  inServiceTriggers?: InServiceTrigger[];
  prediction: {
    strength: 'High' | 'Medium' | 'Low';
    reasoning: string;
  };
  hallucinationCheck: HallucinationCheck;
}

export interface ToastMessage {
  id: string;
  text: string;
  type: 'info' | 'success' | 'error';
}

declare global {
  interface Window {
    aistudio: {
      hasSelectedApiKey: () => Promise<boolean>;
      openSelectKey: () => Promise<void>;
    };
  }
}