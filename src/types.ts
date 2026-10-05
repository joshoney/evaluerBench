import { z } from 'zod';
import { EvalTestCaseSchema, DISPLAY_TYPES } from './evalSchema';

// A parsed and validated *.eval YAML file (see src/evalSchema.ts for the contract)
export type EvalTestCase = z.output<typeof EvalTestCaseSchema>;
export type DisplayType = (typeof DISPLAY_TYPES)[number];

// Hardware and performance metrics captured during generation
export interface ExecutionMetrics {
  timeToFirstTokenMs: number;
  tokensPerSecond: number;
  totalLatencyMs: number;
  inputTokens: number;
  outputTokens: number;
  // True when the server reported no usage and either token count was estimated as chars/4
  tokensEstimated: boolean;
  timestamp: string;
}

// The structured judge evaluation
export interface JudgeEvaluation {
  score: number;       // 0 to 100
  reasoning: string;   // Why the judge gave this score
  passed: boolean;     // score >= passThreshold for llm-judge; exact/regex match otherwise
  passThreshold?: number; // Threshold used to derive `passed` (llm-judge only)
  // True when the judge model itself failed (network, parse, refusal). The run is
  // then ungraded, not a model failure, and is excluded from pass-rate.
  judgeError?: boolean;
}

// The complete, enriched output for a single eval test case
export interface EvalResult {
  evalId: string;
  evalName: string;
  category: string;
  tags: string[];
  modelName: string;
  prompt: string;
  rawOutput: string;
  metrics?: ExecutionMetrics;
  judge?: JudgeEvaluation;
  error?: string;
  display_type?: DisplayType;
  traceId?: string;
  traceUrl?: string;
}

export interface ModelEndpointConfig {
  baseUrl: string;  // e.g., http://localhost:11434/v1 for target, https://api.openai.com/v1 for cloud
  apiKey?: string;  // Optional for local servers, required for cloud evaluators
}

export interface RuntimeConfig {
  targetEndpoint: ModelEndpointConfig;
  evaluatorEndpoint: ModelEndpointConfig & { 
    modelName: string; // Evaluator model is static in config; target model is passed via CLI
  };
  outputDir: string;
  defaultTemperature: number;
}

