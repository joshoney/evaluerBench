// src/state.ts
import { Annotation } from '@langchain/langgraph';
import { EvalTestCase, EvalResult, RuntimeConfig } from './types';

// Executable Runtime Code: Instantiates the State Machine channels and reducers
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
    reducer: (existing, incoming) => {
      if (!incoming || !Array.isArray(incoming)) return existing;
      const map = new Map(existing.map(item => [item.evalId, item]));
      for (const item of incoming) {
        if (!item) continue;
        const prev = map.get(item.evalId) || {};
        // SAFETY: We explicitly merge partial updates into the existing complete result.
        map.set(item.evalId, { ...prev, ...item } as EvalResult);
      }
      return Array.from(map.values());
    },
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

// Compile-Time Export: Extracts the TypeScript type from the runtime object
// Your node files (generate.ts, judge.ts) will import this type!
export type BenchmarkStateType = typeof BenchmarkState.State;