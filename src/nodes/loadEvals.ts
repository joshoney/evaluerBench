import * as fs from 'fs/promises';
import * as path from 'path';
import * as yaml from 'js-yaml';
import { BenchmarkStateType } from '../state';
import { EvalTestCase } from '../types';
import { EvalTestCaseSchema, formatEvalIssues } from '../evalSchema';

/**
 * Reads every *.eval file in ./evals and validates it against EvalTestCaseSchema.
 * Invalid or duplicate files are reported in `errors` and skipped; the remaining
 * evals still run, so one bad file cannot abort a whole benchmark.
 */
export async function loadEvalsNode(state: BenchmarkStateType, fsOverride = fs) {
  const evalsDir = path.resolve(process.cwd(), './evals');
  const testCases: EvalTestCase[] = [];
  const errors: string[] = [];
  const sourceFileById = new Map<string, string>();

  try {
    const files = await fsOverride.readdir(evalsDir);
    const evalFiles = files.filter(file => file.endsWith('.eval')).sort();

    if (evalFiles.length === 0) {
      return { errors: [`No *.eval files found in ${evalsDir}`] };
    }

    for (const file of evalFiles) {
      const filePath = path.join(evalsDir, file);
      let parsed;
      try {
        const fileContent = await fsOverride.readFile(filePath, 'utf-8');
        parsed = yaml.load(fileContent);
      } catch (parseError: any) {
        errors.push(`[${file}] Skipped: failed to parse YAML: ${parseError.message}`);
        continue;
      }

      const validation = EvalTestCaseSchema.safeParse(parsed);
      if (!validation.success) {
        errors.push(`[${file}] Skipped: invalid eval: ${formatEvalIssues(validation.error)}`);
        continue;
      }

      const evalCase = validation.data;
      const firstFile = sourceFileById.get(evalCase.id);
      if (firstFile) {
        errors.push(`[${file}] Skipped: duplicate id "${evalCase.id}" (already defined in ${firstFile})`);
        continue;
      }

      sourceFileById.set(evalCase.id, file);
      testCases.push(evalCase);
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

  for (const err of errors) {
    console.warn(`⚠️  ${err}`);
  }
  console.log(`📋 Loaded ${filteredTestCases.length} eval test cases from ./evals`);

  const result: Partial<BenchmarkStateType> = { testCases: filteredTestCases };
  if (errors.length > 0) {
    result.errors = errors;
  }
  return result;
}
