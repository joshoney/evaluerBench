import { Annotation } from '@langchain/langgraph';
import { EvalTestCase, EvalResult, RuntimeConfig } from './types';

/**
 * Merges partial result updates into the existing results by evalId. Used as the
 * graph's `results` reducer and by the CLI run tracker (src/run.ts), which keeps its
 * own copy of the results so they can be exported if the run is cancelled.
 */
export function mergeResults(existing: EvalResult[], incoming: EvalResult[] | undefined): EvalResult[] {
  if (!incoming || !Array.isArray(incoming)) return existing;
  const map = new Map(existing.map(item => [item.evalId, item]));
  for (const item of incoming) {
    if (!item) continue;
    const prev = map.get(item.evalId) || {};
    // SAFETY: We explicitly merge partial updates into the existing complete result.
    map.set(item.evalId, { ...prev, ...item } as EvalResult);
  }
  return Array.from(map.values());
}

// Graph state channels and their reducers
export const BenchmarkState = Annotation.Root({
  targetModel: Annotation<string>({
    reducer: (x, y) => y ?? x,
  }),
  isParallel: Annotation<boolean>({
    reducer: (x, y) => y ?? x,
  }),
  config: Annotation<RuntimeConfig>({
    reducer: (x, y) => y ?? x,
  }),
  targetEvalId: Annotation<string | undefined>({
    reducer: (x, y) => y ?? x,
  }),
  testCases: Annotation<EvalTestCase[]>({
    reducer: (x, y) => y ?? x,
    default: () => [],
  }),
  currentEvalIndex: Annotation<number>({
    reducer: (x, y) => y ?? x,
    default: () => 0,
  }),
  currentJudgeIndex: Annotation<number>({
    reducer: (x, y) => y ?? x,
    default: () => 0,
  }),
  // ID-Merge Reducer for aggregating parallel worker results safely
  results: Annotation<EvalResult[]>({
    reducer: mergeResults,
    default: () => [],
  }),
  
  errors: Annotation<string[]>({
    reducer: (existing, incoming) => {
      if (!incoming) return existing;
      const newErrors = Array.isArray(incoming) ? incoming : [incoming];
      return existing.concat(newErrors.filter(Boolean));
    },
    default: () => [],
  }),
});

// Static type derived from the runtime annotation above
// Node functions take this as their state parameter type
export type BenchmarkStateType = typeof BenchmarkState.State;