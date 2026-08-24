import { loadEvalsNode } from '../src/nodes/loadEvals';
import { BenchmarkStateType } from '../src/state';

describe('loadEvalsNode', () => {
  const mockFs = {
    readdir: jest.fn(),
    readFile: jest.fn()
  };

  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('should load and return parsed YAML eval cases', async () => {
    mockFs.readdir.mockResolvedValue(['test1.eval', 'test2.txt']);
    mockFs.readFile.mockResolvedValue('id: test1\nprompt: hello');

    // SAFETY: Testing mock state
    const state = {} satisfies Partial<BenchmarkStateType> as BenchmarkStateType;
    // SAFETY: Testing mock
    const result = await loadEvalsNode(state, mockFs as any);

    expect(result.testCases).toHaveLength(1);
    expect(result.testCases![0].id).toBe('test1');
    expect(result.errors).toBeUndefined();
  });

  it('should filter by targetEvalId if provided', async () => {
    mockFs.readdir.mockResolvedValue(['test1.eval', 'test2.eval']);
    mockFs.readFile
      .mockResolvedValueOnce('id: test1\nprompt: hello')
      .mockResolvedValueOnce('id: test2\nprompt: world');

    // SAFETY: Testing mock state
    const state = { targetEvalId: 'test2' } satisfies Partial<BenchmarkStateType> as BenchmarkStateType;
    // SAFETY: Testing mock
    const result = await loadEvalsNode(state, mockFs as any);

    expect(result.testCases).toHaveLength(1);
    expect(result.testCases![0].id).toBe('test2');
  });

  it('should return error if targetEvalId is not found', async () => {
    mockFs.readdir.mockResolvedValue(['test1.eval']);
    mockFs.readFile.mockResolvedValue('id: test1\nprompt: hello');

    // SAFETY: Testing mock state
    const state = { targetEvalId: 'missing-test' } satisfies Partial<BenchmarkStateType> as BenchmarkStateType;
    // SAFETY: Testing mock
    const result = await loadEvalsNode(state, mockFs as any);

    expect(result.testCases).toHaveLength(0);
    expect(result.errors).toContain('Could not find any eval matching ID: missing-test');
  });
});
