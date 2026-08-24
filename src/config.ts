import * as dotenv from 'dotenv';
import * as fs from 'fs';
import * as path from 'path';
import { RuntimeConfig } from './types';

// Load environment variables from .env file into process.env
dotenv.config();

const DEFAULT_CONFIG: RuntimeConfig = {
  targetEndpoint: {
    baseUrl: 'http://localhost:11434/v1', // Standard local Ollama/vLLM port
  },
  evaluatorEndpoint: {
    baseUrl: 'https://api.openai.com/v1',
    modelName: 'gpt-4o-mini', // Fast, cheap default for LLM-as-a-judge
  },
  outputDir: './results',
  defaultTemperature: 0.2,
};

export function loadRuntimeConfig(configPath: string = './config.json', fsOverride = fs): RuntimeConfig {
  let fileConfig: Partial<RuntimeConfig> = {};

  const fullPath = path.resolve(process.cwd(), configPath);
  if (fsOverride.existsSync(fullPath)) {
    try {
      const rawData = fsOverride.readFileSync(fullPath, 'utf-8');
      fileConfig = JSON.parse(rawData);
    } catch (error: any) {
      console.warn(`[Config] Failed to parse ${configPath}, using defaults. Error: ${error.message}`);
    }
  }

  // Merge defaults -> JSON file -> Environment variable overrides
  return {
    targetEndpoint: {
      baseUrl: process.env.TARGET_BASE_URL || fileConfig.targetEndpoint?.baseUrl || DEFAULT_CONFIG.targetEndpoint.baseUrl,
      apiKey: process.env.TARGET_API_KEY || fileConfig.targetEndpoint?.apiKey || 'not-needed-for-local',
    },
    evaluatorEndpoint: {
      baseUrl: process.env.EVALUATOR_BASE_URL || fileConfig.evaluatorEndpoint?.baseUrl || DEFAULT_CONFIG.evaluatorEndpoint.baseUrl,
      apiKey: process.env.EVALUATOR_API_KEY || fileConfig.evaluatorEndpoint?.apiKey,
      modelName: process.env.EVALUATOR_MODEL || fileConfig.evaluatorEndpoint?.modelName || DEFAULT_CONFIG.evaluatorEndpoint.modelName,
    },
    outputDir: fileConfig.outputDir || DEFAULT_CONFIG.outputDir,
    defaultTemperature: fileConfig.defaultTemperature ?? DEFAULT_CONFIG.defaultTemperature,
  };
}