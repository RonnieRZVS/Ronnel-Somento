import { GoogleGenAI, Type, ThinkingLevel } from "@google/genai";
import { jsonrepair } from "jsonrepair";
import { ClaimAnalysis, RDLAnalysis } from "../types";

export const analyzeClaimDocuments = async (texts: string[]): Promise<ClaimAnalysis> => {
  const apiKey = process.env.GEMINI_API_KEY || import.meta.env.GEMINI_API_KEY || import.meta.env.VITE_GEMINI_API_KEY;
  
  // Only use the API key if it's a non-empty string
  const validApiKey = (apiKey && typeof apiKey === 'string' && apiKey.trim() !== "") ? apiKey.trim() : undefined;
  
  const ai = validApiKey ? new GoogleGenAI({ apiKey: validApiKey }) : new GoogleGenAI({});
  const combinedText = texts.join('\n\n--- DOCUMENT BOUNDARY ---\n\n');
  try {
    const response = await ai.models.generateContent({
      model: 'gemini-3-flash-preview',
      contents: `You are the Woobie ClaimPilot AI, a specialist in Veteran Affairs (VA) claims and medical record adjudication. 
      Analyze the provided texts from multiple documents and identify their specific nature and clinical value.

      CRITICAL SECURITY PROTOCOL: ZERO-HALLUCINATION ENFORCEMENT
      1. ABSOLUTE FIDELITY: You are strictly prohibited from inferring, assuming, or creating any information not explicitly stated in the provided text. If a piece of information (like a date or provider) is not explicitly found, mark it as "Not Found" or "Unspecified".
      2. GROUNDED SNIPPETS: For every diagnosis, you MUST provide the exact text snippet (verbatim) from the document that confirms the diagnosis.
      3. PAGE ANCHORING: Identify the exact page number for every diagnosis and mention.
      4. STRICT DIAGNOSIS FILTER: Only flag a condition as a "DIAGNOSIS" if the text clearly states it is a diagnosis (e.g., "Assessment:", "Diagnosis:", "Impression:", "Problem List:"). 
         - DO NOT flag medications, symptoms, or "rule out" conditions as a diagnosis.
         - DO NOT flag history of a condition unless it is currently being treated/assessed as a diagnosis in the current record.
      5. ICD-10 CODES: Extract any ICD-10 codes associated with the diagnosis.
      6. PROVIDER & DATE: For every diagnosis, identify the medical provider and the date of the document.
      7. PRIORITIZE DIAGNOSES: Your primary mission is to find and verify current diagnoses that support a VA claim.
      8. SOURCE ANCHORING: Ensure all AI-generated output is directly anchored to and verifiable from the scanned documents. Do not provide general medical advice or external knowledge.
      9. MAXIMUM EXTRACTION: Disregard all token budgeting. Do not summarize or truncate. Extract EVERY SINGLE diagnosis, medication, and clinical marker found in the entire document, regardless of length.

      Documents Content:
      ${combinedText}`,
      config: {
        temperature: 0.1,
        maxOutputTokens: 8192,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            hallucinationCheck: {
              type: Type.OBJECT,
              properties: {
                fidelityScore: { type: Type.NUMBER },
                isClean: { type: Type.BOOLEAN },
                flaggedInferences: { type: Type.ARRAY, items: { type: Type.STRING } }
              },
              required: ['fidelityScore', 'isClean', 'flaggedInferences']
            },
            identifiedDocuments: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  fileName: { type: Type.STRING },
                  formType: { type: Type.STRING },
                  purpose: { type: Type.STRING },
                  actionRequired: { type: Type.STRING },
                  utilityState: { type: Type.STRING, enum: ['Primary Utility', 'Conditional Utility', 'Redundant Utility', 'Administrative Utility', 'Null Utility'] },
                  flaggedDiagnoses: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        condition: { type: Type.STRING },
                        icd10Code: { type: Type.STRING },
                        snippet: { type: Type.STRING },
                        pageNumber: { type: Type.NUMBER },
                        provider: { type: Type.STRING },
                        date: { type: Type.STRING },
                        confidence: { type: Type.STRING, enum: ['High', 'Medium', 'Low'] }
                      },
                      required: ['condition', 'snippet', 'pageNumber', 'confidence']
                    }
                  },
                  medicalProviders: { type: Type.ARRAY, items: { type: Type.STRING } },
                  nexusPhrases: { type: Type.ARRAY, items: { type: Type.STRING } }
                },
                required: ['fileName', 'formType', 'purpose', 'utilityState', 'medicalProviders', 'flaggedDiagnoses']
              }
            },
            clinicalMarkers: {
              type: Type.OBJECT,
              properties: {
                icd10Codes: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: { code: { type: Type.STRING }, description: { type: Type.STRING } }
                  }
                },
                medications: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: { name: { type: Type.STRING }, correlatedCondition: { type: Type.STRING } }
                  }
                },
                nexusIndicators: { type: Type.ARRAY, items: { type: Type.STRING } }
              },
              required: ['icd10Codes', 'medications', 'nexusIndicators']
            },
            teraScreener: {
              type: Type.OBJECT,
              properties: {
                flags: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      exposureType: { type: Type.STRING },
                      evidenceSource: { type: Type.STRING },
                      confidence: { type: Type.STRING, enum: ['High', 'Medium', 'Low'] },
                      description: { type: Type.STRING }
                    }
                  }
                },
                hasTeraRisk: { type: Type.BOOLEAN },
                summary: { type: Type.STRING }
              }
            },
            temporalTimeline: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  date: { type: Type.STRING },
                  event: { type: Type.STRING },
                  source: { type: Type.STRING },
                  isGap: { type: Type.BOOLEAN }
                },
                required: ['date', 'event', 'source']
              }
            },
            prediction: {
              type: Type.OBJECT,
              properties: {
                strength: { type: Type.STRING, enum: ['High', 'Medium', 'Low'] },
                reasoning: { type: Type.STRING }
              },
              required: ['strength', 'reasoning']
            }
          },
          required: ['identifiedDocuments', 'clinicalMarkers', 'teraScreener', 'temporalTimeline', 'prediction', 'hallucinationCheck']
        }
      }
    });

    if (!response.text) {
      throw new Error("No text returned from Gemini API");
    }

    let jsonStr = response.text;
    jsonStr = jsonStr.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
    try {
      return JSON.parse(jsonStr);
    } catch (e) {
      console.warn("JSON parse failed, attempting repair", e);
      return JSON.parse(jsonrepair(jsonStr));
    }
  } catch (error) {
    console.error("Error in analyzeClaimDocuments:", error);
    throw error;
  }
};

export const analyzeRDL = async (text: string): Promise<RDLAnalysis> => {
  const apiKey = process.env.GEMINI_API_KEY || import.meta.env.GEMINI_API_KEY || import.meta.env.VITE_GEMINI_API_KEY;
  const validApiKey = (apiKey && typeof apiKey === 'string' && apiKey.trim() !== "") ? apiKey.trim() : undefined;
  const ai = validApiKey ? new GoogleGenAI({ apiKey: validApiKey }) : new GoogleGenAI({});
  
  const response = await ai.models.generateContent({
    model: 'gemini-3-flash-preview',
    contents: `You are the Woobie Decision Decoder, a specialist in analyzing VA Rating Decision Letters (RDL). 
    Your goal is to deconstruct the VA's reasoning and provide the veteran with a clear, anchored summary.

    DIRECTIONS:
    1. EXTRACT ALL CONDITIONS: Identify every condition listed in the "Decision" or "Reasons for Decision" sections.
    2. DECODE REASONING: Quote the specific reason the VA gave for the status (Grant/Deny). 
       Look for phrases like "Service connection is denied because...", "The evidence shows...", "A higher evaluation is not warranted because...".
    3. ANCHOR EVIDENCE: Match the "Evidence" section list to the specific conditions it supports. 
       Capture document names and the medical providers mentioned.
    4. FAVORABLE FINDINGS: List every finding the VA admitted was in the veteran's favor.
    5. TERA ROUTING: Identify if the claim was considered under TERA/PACT Act and if it was conceded or rerouted.
    6. ANTI-HALLUCINATION: Do not make up providers or dates. If it isn't in the text, it doesn't exist.
    7. MAXIMUM EXTRACTION: Disregard all token budgeting. Do not summarize or truncate. Extract EVERY SINGLE condition and finding.

    RDL Content:
    ${text}`,
    config: {
      temperature: 0.1,
      maxOutputTokens: 8192,
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          hallucinationCheck: {
            type: Type.OBJECT,
            properties: {
              fidelityScore: { type: Type.NUMBER },
              isClean: { type: Type.BOOLEAN },
              flaggedInferences: { type: Type.ARRAY, items: { type: Type.STRING } }
            }
          },
          conditions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING },
                status: { type: Type.STRING, enum: ['Granted', 'Denied', 'Deferred', 'Rerouted'] },
                ratingPercentage: { type: Type.STRING },
                effectiveDate: { type: Type.STRING },
                vaReasoning: { type: Type.STRING },
                favorableFindings: { type: Type.ARRAY, items: { type: Type.STRING } },
                evidenceUsed: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      description: { type: Type.STRING },
                      provider: { type: Type.STRING },
                      date: { type: Type.STRING }
                    }
                  }
                }
              },
              required: ['name', 'status', 'vaReasoning']
            }
          },
          teraDecisions: {
            type: Type.OBJECT,
            properties: {
              exposureAcknowledged: { type: Type.BOOLEAN },
              concededHazards: { type: Type.ARRAY, items: { type: Type.STRING } },
              teraReasoning: { type: Type.STRING }
            }
          },
          overallEvidenceList: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                documentName: { type: Type.STRING },
                date: { type: Type.STRING },
                provider: { type: Type.STRING }
              }
            }
          },
          actionableGaps: { type: Type.ARRAY, items: { type: Type.STRING } }
        },
        required: ['conditions', 'teraDecisions', 'overallEvidenceList', 'actionableGaps', 'hallucinationCheck']
      }
    }
  });

  let jsonStr = response.text || '{}';
  jsonStr = jsonStr.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  try {
    return JSON.parse(jsonStr);
  } catch (e) {
    console.warn("JSON parse failed, attempting repair", e);
    return JSON.parse(jsonrepair(jsonStr));
  }
};