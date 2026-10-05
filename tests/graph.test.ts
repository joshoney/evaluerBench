import { shouldContinueGenLoop, shouldContinueJudgeLoop, routeGenerationMode, routeJudgeMode } from '../src/graph';
import { BenchmarkStateType } from '../src/state';

describe('Graph Routing Logic', () => {
  describe('shouldContinueGenLoop', () => {
    it('should continue generating if currentEvalIndex < testCases.length', () => {
      // SAFETY: Partial mock state for testing
      const state = { currentEvalIndex: 0, testCases: [{}, {}] as any, errors: [] } satisfies Partial<BenchmarkStateType> as BenchmarkStateType;
      expect(shouldContinueGenLoop(state)).toBe('generate');
    });

    it('should transition to judging if currentEvalIndex >= testCases.length', () => {
      // SAFETY: Partial mock state for testing
      const state = { currentEvalIndex: 2, testCases: [{}, {}] as any, errors: [] } satisfies Partial<BenchmarkStateType> as BenchmarkStateType;
      expect(shouldContinueGenLoop(state)).toBe('start_judging');
    });
  });

  describe('shouldContinueJudgeLoop', () => {
    it('should continue judging if currentJudgeIndex < results.length', () => {
      // SAFETY: Partial mock state for testing
      const state = { currentJudgeIndex: 0, results: [{}, {}] as any, errors: [] } satisfies Partial<BenchmarkStateType> as BenchmarkStateType;
      expect(shouldContinueJudgeLoop(state)).toBe('judge');
    });

    it('should transition to export if currentJudgeIndex >= results.length', () => {
      // SAFETY: Partial mock state for testing
      const state = { currentJudgeIndex: 2, results: [{}, {}] as any, errors: [] } satisfies Partial<BenchmarkStateType> as BenchmarkStateType;
      expect(shouldContinueJudgeLoop(state)).toBe('export');
    });
  });

  describe('routeGenerationMode', () => {
    it('should map to generate_parallel if isParallel is true', () => {
      // SAFETY: Partial mock state for testing
      const state = { isParallel: true, testCases: [{}, {}] as any, errors: [] } satisfies Partial<BenchmarkStateType> as BenchmarkStateType;
      // SAFETY: The return type is Send[] when parallel
      const routes = routeGenerationMode(state) as any[];
      expect(routes.length).toBe(2);
      expect(routes[0].node).toBe('generate_worker');
    });

    it('should route to sequential generate if isParallel is false', () => {
      // SAFETY: Partial mock state for testing
      const state = { isParallel: false, testCases: [{}] as any, errors: [] } satisfies Partial<BenchmarkStateType> as BenchmarkStateType;
      expect(routeGenerationMode(state)).toBe('generate');
    });

    it('should still generate when some eval files failed to load', () => {
      // SAFETY: Partial mock state for testing
      const state = { isParallel: false, testCases: [{}] as any, errors: ['[bad.eval] Skipped: invalid eval'] } satisfies Partial<BenchmarkStateType> as BenchmarkStateType;
      expect(routeGenerationMode(state)).toBe('generate');
    });

    it('should skip to export when there are no test cases', () => {
      // SAFETY: Partial mock state for testing
      const state = { isParallel: true, testCases: [], errors: [] } satisfies Partial<BenchmarkStateType> as BenchmarkStateType;
      expect(routeGenerationMode(state)).toBe('export');
    });
  });

  describe('routeJudgeMode', () => {
    it('should map to judge_parallel if isParallel is true', () => {
      // SAFETY: Partial mock state for testing
      const state = { isParallel: true, results: [{}, {}] as any, errors: [] } satisfies Partial<BenchmarkStateType> as BenchmarkStateType;
      // SAFETY: The return type is Send[] when parallel
      const routes = routeJudgeMode(state) as any[];
      expect(routes.length).toBe(2);
      expect(routes[0].node).toBe('judge_worker');
    });

    it('should route to sequential judge if isParallel is false', () => {
      // SAFETY: Partial mock state for testing
      const state = { isParallel: false, results: [{}] as any, errors: [] } satisfies Partial<BenchmarkStateType> as BenchmarkStateType;
      expect(routeJudgeMode(state)).toBe('judge');
    });
  });
});
