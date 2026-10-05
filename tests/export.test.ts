import { computeRunSummary } from '../src/nodes/export';
import { BenchmarkStateType } from '../src/state';

describe('computeRunSummary', () => {
  // SAFETY: Partial mock state; computeRunSummary only reads testCases and results.
  const state = {
    testCases: [
      { id: 'pass', is_graded: true, grading_type: 'llm-judge' },
      { id: 'fail', is_graded: true, grading_type: 'exact-match' },
      { id: 'timeout', is_graded: true, grading_type: 'llm-judge' },
      { id: 'gen-error', is_graded: true, grading_type: 'llm-judge' }, // produced no result at all
      { id: 'judge-broke', is_graded: true, grading_type: 'llm-judge' },
      { id: 'ungraded', is_graded: false, grading_type: 'none' },
    ],
    results: [
      { evalId: 'pass', judge: { score: 90, passed: true, reasoning: '' } },
      { evalId: 'fail', judge: { score: 0, passed: false, reasoning: '' } },
      { evalId: 'timeout', error: 'TIMEOUT' },
      { evalId: 'judge-broke', judge: { score: 0, passed: false, reasoning: '', judgeError: true } },
      { evalId: 'ungraded' },
    ],
  } as BenchmarkStateType;

  it('reports pass rate over graded and over attempted, excluding judge errors', () => {
    expect(computeRunSummary(state)).toEqual({
      attempted: 4,  // pass, fail, timeout, gen-error
      graded: 2,     // pass, fail
      passed: 1,
      judgeErrors: 1,
      passRateGraded: 50,
      passRateAttempted: 25,
    });
  });

  it('returns null rates when nothing is graded', () => {
    // SAFETY: Partial mock state for testing
    const empty = { testCases: [], results: [] } satisfies Partial<BenchmarkStateType> as BenchmarkStateType;
    expect(computeRunSummary(empty)).toMatchObject({ passRateGraded: null, passRateAttempted: null });
  });
});
