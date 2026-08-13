// Represents the parsed data from an individual *.eval YAML file
export interface EvalTestCase {
  id: string;
  name: string;
  category: string;
  tags: string[];
  temperature_override?: number;
  prompt: string;
  is_graded: boolean;
  grading_type: 'exact-match' | 'regex' | 'llm-judge';
  reference_answer?: string;
  judge_prompt?: string;
  display_type?: 'text' | 'code' | 'html-iframe'; // Tells the UI how to render rawOutput
  timeout_ms?: number;
}

// Hardware and performance metrics captured during generation
export interface ExecutionMetrics {
  timeToFirstTokenMs: number;
  tokensPerSecond: number;
  totalLatencyMs: number;
  inputTokens: number;
  outputTokens: number;
  timestamp: string;
}

// The structured judge evaluation
export interface JudgeEvaluation {
  score: number;       // e.g., 1 to 5, or 0 to 100
  reasoning: string;   // Why the judge gave this score
  passed: boolean;     // Threshold check for quick filtering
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
  display_type?: 'text' | 'code' | 'html-iframe';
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

