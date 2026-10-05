import { runJudgeNode } from '../src/nodes/judge';
import { BenchmarkStateType } from '../src/state';

describe('Judge Node', () => {
  const mockWithStructuredOutput = jest.fn().mockReturnValue({
    invoke: jest.fn().mockResolvedValue({
      score: 85,
      passed: true,
      reasoning: 'Good output'
    })
  });

  // SAFETY: Mock factory testing injection
  const mockFactory = () => ({
    withStructuredOutput: mockWithStructuredOutput
  } as any);

  it('should handle exact-match grading', async () => {
    // SAFETY: Partial mock state for testing
    const state = {
      currentJudgeIndex: 0,
      testCases: [{ id: 'mock-eval-exact-match', is_graded: true, grading_type: 'exact-match', reference_answer: '42' }],
      results: [{ evalId: 'mock-eval-exact-match', rawOutput: ' 42 ' }]
    } satisfies Partial<BenchmarkStateType> as BenchmarkStateType;

    const result = await runJudgeNode(state, mockFactory);

    expect(result.currentJudgeIndex).toBe(1);
    expect(result.results![0].judge).toEqual({
      score: 100,
      passed: true,
      reasoning: 'Exact match evaluation: Expected "42", got "42".'
    });
  });

  it('should handle regex grading', async () => {
    // SAFETY: Partial mock state for testing
    const state = {
      currentJudgeIndex: 0,
      testCases: [{ id: 'mock-eval-regex-match', is_graded: true, grading_type: 'regex', reference_answer: '^hello.*world$' }],
      results: [{ evalId: 'mock-eval-regex-match', rawOutput: 'hello beautiful world' }]
    } satisfies Partial<BenchmarkStateType> as BenchmarkStateType;

    const result = await runJudgeNode(state, mockFactory);

    expect(result.currentJudgeIndex).toBe(1);
    expect(result.results![0].judge).toEqual({
      score: 100,
      passed: true,
      reasoning: 'Regex evaluation against pattern /^hello.*world$/i.'
    });
  });

  it('should handle llm-judge grading', async () => {
    // SAFETY: Partial mock state for testing
    const state = {
      currentJudgeIndex: 0,
      config: { evaluatorEndpoint: { modelName: 'eval-model', baseUrl: 'url' } },
      testCases: [{ id: 'mock-eval-llm-judge', is_graded: true, grading_type: 'llm-judge' }],
      results: [{ evalId: 'mock-eval-llm-judge', rawOutput: 'test' }]
    } satisfies Partial<BenchmarkStateType> as BenchmarkStateType;

    const result = await runJudgeNode(state, mockFactory);

    expect(result.currentJudgeIndex).toBe(1);
    expect(result.results![0].judge).toEqual({
      score: 85,
      passed: true,
      passThreshold: 70,
      reasoning: 'Good output'
    });
  });
});
