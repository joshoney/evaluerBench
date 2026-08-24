import { runGenerationNode } from '../src/nodes/generate';
import { BenchmarkStateType } from '../src/state';

describe('Generate Node', () => {
  const mockStream = jest.fn();
  // SAFETY: Mocks ChatOpenAI for testing purposes without needing its full interface.
  const mockFactory = () => ({ stream: mockStream } as any);

  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('should generate output and calculate metrics', async () => {
    // Mock the async generator stream
    mockStream.mockImplementation(async function* () {
      yield { content: 'hello ' };
      yield { content: 'world', usage_metadata: { input_tokens: 10, output_tokens: 2 } };
    });

    // SAFETY: Partial mock state for testing
    const state = {
      currentEvalIndex: 0,
      targetModel: 'test-model',
      config: { targetEndpoint: { baseUrl: 'url' }, defaultTemperature: 0 },
      testCases: [{ id: 'mock-eval-generate-basic', prompt: 'say hello', display_type: 'text' }],
    } satisfies Partial<BenchmarkStateType> as BenchmarkStateType;

    const result = await runGenerationNode(state, mockFactory);

    expect(result.currentEvalIndex).toBe(1);
    expect(result.results![0].rawOutput).toBe('hello world');
    expect(result.results![0].metrics!.inputTokens).toBe(10);
    expect(result.results![0].metrics!.outputTokens).toBe(2);
    expect(result.results![0].metrics!.tokensPerSecond).toBeGreaterThan(0);
  });

  it('should clean html iframe markdown wrappers', async () => {
    mockStream.mockImplementation(async function* () {
      yield { content: '```html\n<div>hello</div>\n```' };
    });

    // SAFETY: Partial mock state for testing
    const state = {
      currentEvalIndex: 0,
      targetModel: 'test-model',
      config: { targetEndpoint: { baseUrl: 'url' } },
      testCases: [{ id: 'mock-eval-generate-html', prompt: 'html', display_type: 'html-iframe' }],
    } satisfies Partial<BenchmarkStateType> as BenchmarkStateType;

    const result = await runGenerationNode(state, mockFactory);
    
    expect(result.results![0].rawOutput).toBe('<div>hello</div>');
  });

  it('should return error if model fails to stream', async () => {
    mockStream.mockRejectedValue(new Error('Network failure'));

    // SAFETY: Partial mock state for testing
    const state = {
      currentEvalIndex: 0,
      targetModel: 'test-model',
      config: { targetEndpoint: { baseUrl: 'url' } },
      testCases: [{ id: 'mock-eval-generate-network-error', prompt: 'hello' }],
    } satisfies Partial<BenchmarkStateType> as BenchmarkStateType;

    const result = await runGenerationNode(state, mockFactory);

    expect(result.currentEvalIndex).toBe(1);
    expect(result.errors![0]).toContain('Network failure');
  });
});
