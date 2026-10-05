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

describe('loadEvalsNode schema validation', () => {
  // File name -> YAML content, served by a fake fs
  function fakeFs(files: Map<string, string>) {
    return {
      readdir: async () => [...files.keys()],
      readFile: async (filePath: string) => files.get(filePath.split(/[\\/]/).pop()!),
    };
  }

  async function load(files: Map<string, string>, targetEvalId?: string) {
    // SAFETY: Testing mock state
    const state = { targetEvalId } satisfies Partial<BenchmarkStateType> as BenchmarkStateType;
    // SAFETY: Only readdir/readFile are used by loadEvalsNode.
    return loadEvalsNode(state, fakeFs(files) as any);
  }

  beforeEach(() => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    jest.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('applies defaults to a minimal eval', async () => {
    const result = await load(new Map([['a.eval', 'id: a\nprompt: hello']]));

    expect(result.testCases![0]).toEqual({
      id: 'a',
      name: 'a',
      prompt: 'hello',
      category: 'general',
      tags: [],
      is_graded: true,
      grading_type: 'llm-judge',
    });
  });

  it('skips an invalid file with a clear error but still loads the rest', async () => {
    const result = await load(new Map([
      ['a-bad.eval', 'id: bad\nprompt: hi\ngrading_type: "fuzzy"'],
      ['b-good.eval', 'id: good\nprompt: hi'],
    ]));

    expect(result.testCases!.map(t => t.id)).toEqual(['good']);
    expect(result.errors).toHaveLength(1);
    expect(result.errors![0]).toMatch(/^\[a-bad\.eval\] Skipped: invalid eval: grading_type:/);
  });

  it('skips files that are not valid YAML', async () => {
    const result = await load(new Map([
      ['a.eval', 'id: [unclosed'],
      ['b.eval', 'id: b\nprompt: hi'],
    ]));

    expect(result.testCases!.map(t => t.id)).toEqual(['b']);
    expect(result.errors![0]).toContain('[a.eval] Skipped: failed to parse YAML');
  });

  it.each([
    ['missing id', 'prompt: hi'],
    ['missing prompt', 'id: x'],
    ['empty prompt', 'id: x\nprompt: ""'],
    ['unknown key (typo)', 'id: x\nprompt: hi\ngrading_typ: "regex"'],
    ['pass_threshold out of range', 'id: x\nprompt: hi\npass_threshold: 150'],
    ['non-numeric timeout', 'id: x\nprompt: hi\ntimeout_ms: "soon"'],
    ['bad display_type', 'id: x\nprompt: hi\ndisplay_type: "pdf"'],
    ['scalar document', 'just a string'],
  ])('rejects %s', async (_label, yamlText) => {
    const result = await load(new Map([['x.eval', yamlText]]));

    expect(result.testCases).toEqual([]);
    expect(result.errors![0]).toContain('[x.eval] Skipped: invalid eval');
  });

  it.each(['exact-match', 'regex'])('requires reference_answer when grading_type is %s', async (gradingType) => {
    const result = await load(new Map([['x.eval', `id: x\nprompt: hi\ngrading_type: "${gradingType}"`]]));

    expect(result.testCases).toEqual([]);
    expect(result.errors![0]).toContain(`reference_answer: reference_answer is required when grading_type is "${gradingType}"`);
  });

  it('rejects a regex reference_answer that does not compile', async () => {
    const result = await load(new Map([['x.eval', 'id: x\nprompt: hi\ngrading_type: "regex"\nreference_answer: "(unclosed"']]));

    expect(result.errors![0]).toContain('reference_answer is not a valid regex');
  });

  it('accepts grading_type "none" only for ungraded evals', async () => {
    const result = await load(new Map([
      ['a.eval', 'id: a\nprompt: hi\nis_graded: false\ngrading_type: "none"'],
      ['b.eval', 'id: b\nprompt: hi\nis_graded: true\ngrading_type: "none"'],
    ]));

    expect(result.testCases!.map(t => t.id)).toEqual(['a']);
    expect(result.errors![0]).toContain('[b.eval] Skipped: invalid eval: is_graded: grading_type "none" requires is_graded: false');
  });

  it('rejects duplicate ids, keeping the first file', async () => {
    const result = await load(new Map([
      ['a.eval', 'id: same\nprompt: first'],
      ['b.eval', 'id: same\nprompt: second'],
    ]));

    expect(result.testCases!.map(t => t.prompt)).toEqual(['first']);
    expect(result.errors).toEqual(['[b.eval] Skipped: duplicate id "same" (already defined in a.eval)']);
  });

  it('validates every eval shipped in ./evals', async () => {
    // SAFETY: Empty state; loadEvalsNode only reads targetEvalId.
    const result = await loadEvalsNode({} as BenchmarkStateType);

    expect(result.errors).toBeUndefined();
    expect(result.testCases!.length).toBeGreaterThan(0);
  });
});
