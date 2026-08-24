import * as fs from 'fs/promises';
import * as path from 'path';
import * as yaml from 'js-yaml';
import { BenchmarkStateType } from '../state';
import { EvalTestCase } from '../types';

export async function loadEvalsNode(state: BenchmarkStateType, fsOverride = fs) {
  const evalsDir = path.resolve(process.cwd(), './evals');
  const testCases: EvalTestCase[] = [];
  const errors: string[] = [];

  try {
    const files = await fsOverride.readdir(evalsDir);
    const evalFiles = files.filter(file => file.endsWith('.eval'));

    if (evalFiles.length === 0) {
      return { errors: [`No *.eval files found in ${evalsDir}`] };
    }

    for (const file of evalFiles) {
      const filePath = path.join(evalsDir, file);
      try {
        const fileContent = await fsOverride.readFile(filePath, 'utf-8');
        // SAFETY: The parsed object is immediately validated below for required fields.
        const parsed = yaml.load(fileContent) as EvalTestCase;

        // Basic validation to ensure required YAML fields exist
        if (!parsed.id || !parsed.prompt) {
          errors.push(`[${file}] Missing required fields: 'id' and 'prompt' are mandatory.`);
          continue;
        }

        testCases.push(parsed);
      } catch (parseError: any) {
        errors.push(`[${file}] Failed to parse YAML: ${parseError.message}`);
      }
    }
  } catch (dirError: any) {
    return { errors: [`Failed to access evals directory at ${evalsDir}: ${dirError.message}`] };
  }

  let filteredTestCases = testCases;
  if (state.targetEvalId) {
    filteredTestCases = testCases.filter(t => t.id === state.targetEvalId);
    if (filteredTestCases.length === 0) {
      errors.push(`Could not find any eval matching ID: ${state.targetEvalId}`);
    }
  }

  console.log(`📋 Loaded ${filteredTestCases.length} eval test cases from ./evals`);
  
  const result: Partial<BenchmarkStateType> = { testCases: filteredTestCases };
  if (errors.length > 0) {
    result.errors = errors;
  }
  return result;
}