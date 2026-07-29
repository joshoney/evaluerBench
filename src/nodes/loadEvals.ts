import * as fs from 'fs/promises';
import * as path from 'path';
import * as yaml from 'js-yaml';
import { BenchmarkStateType } from '../state';
import { EvalTestCase } from '../types';

export async function loadEvalsNode(state: BenchmarkStateType) {
  const evalsDir = path.resolve(process.cwd(), './evals');
  const testCases: EvalTestCase[] = [];
  const errors: string[] = [];

  try {
    const files = await fs.readdir(evalsDir);
    const evalFiles = files.filter(file => file.endsWith('.eval'));

    if (evalFiles.length === 0) {
      return { errors: [`No *.eval files found in ${evalsDir}`] };
    }

    for (const file of evalFiles) {
      const filePath = path.join(evalsDir, file);
      try {
        const fileContent = await fs.readFile(filePath, 'utf-8');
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

  console.log(`📋 Loaded ${testCases.length} eval test cases from ./evals`);
  
  const result: Partial<BenchmarkStateType> = { testCases };
  if (errors.length > 0) {
    result.errors = errors;
  }
  return result;
}