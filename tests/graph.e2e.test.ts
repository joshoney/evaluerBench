import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { buildBenchmarkGraph } from '../src/graph';
import { BenchmarkStateType } from '../src/state';

// Runs the compiled graph end to end (load -> generate -> judge -> export) with fake
// models and a fake evals directory, so node wiring bugs fail here instead of at runtime.

const EVAL_FILES = new Map([
  ['exact.eval', [
    'id: "e2e-exact"',
    'name: "Exact"',
    'category: "logic"',
    'tags: []',
    'prompt: "What is 6 x 7?"',
    'is_graded: true',
    'grading_type: "exact-match"',
    'reference_answer: "42"',
  ].join('\n')],
  ['judged.eval', [
    'id: "e2e-judged"',
    'name: "Judged"',
    'category: "writing"',
    'tags: []',
    'prompt: "Write a haiku."',
    'is_graded: true',
    'grading_type: "llm-judge"',
  ].join('\n')],
  ['artifact.eval', [
    'id: "e2e-artifact"',
    'name: "Artifact"',
    'category: "visual"',
    'tags: []',
    'prompt: "Build a page."',
    'is_graded: false',
    'grading_type: "llm-judge"',
    'display_type: "html-iframe"',
  ].join('\n')],
]);

const OUTPUTS = new Map([
  ['What is 6 x 7?', '42'],
  ['Write a haiku.', 'An old silent pond'],
  ['Build a page.', '<div>hello</div>'],
]);

const fakeFs = {
  readdir: async () => [...EVAL_FILES.keys()],
  readFile: async (filePath: string) => EVAL_FILES.get(path.basename(filePath)),
};

const fakeTargetModelFactory = () => ({
  stream: async (prompt: string) =>
    (async function* () {
      yield { content: OUTPUTS.get(prompt), usage_metadata: { input_tokens: 5, output_tokens: 3 } };
    })(),
});

const judgeInvoke = jest.fn().mockResolvedValue({ score: 90, passed: true, reasoning: 'ok' });
const fakeJudgeModelFactory = () => ({
  withStructuredOutput: () => ({ invoke: judgeInvoke }),
});

describe.each([
  ['sequential', false],
  ['parallel', true],
])('Benchmark graph end to end (%s)', (_mode, isParallel) => {
  let outputDir: string;

  beforeEach(async () => {
    outputDir = await fs.mkdtemp(path.join(os.tmpdir(), 'evaluerbench-e2e-'));
    judgeInvoke.mockClear();
    jest.spyOn(console, 'log').mockImplementation(() => {});
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await fs.rm(outputDir, { recursive: true, force: true });
  });

  it('generates, grades and exports every eval', async () => {
    const graph = buildBenchmarkGraph({
      // SAFETY: Only readdir/readFile are used by loadEvalsNode.
      fs: fakeFs as any,
      // SAFETY: Only stream() is used by runGenerationNode.
      targetModelFactory: fakeTargetModelFactory as any,
      // SAFETY: Only withStructuredOutput().invoke() is used by runJudgeNode.
      judgeModelFactory: fakeJudgeModelFactory as any,
    });

    // SAFETY: Partial initial state, matching what src/index.ts passes to invoke().
    const initialState = {
      targetModel: 'fake-model',
      isParallel,
      config: {
        targetEndpoint: { baseUrl: 'http://target.invalid/v1' },
        evaluatorEndpoint: { baseUrl: 'http://judge.invalid/v1', modelName: 'judge' },
        outputDir,
        defaultTemperature: 0,
      },
      testCases: [],
      currentEvalIndex: 0,
      results: [],
      errors: [],
    } satisfies Partial<BenchmarkStateType> as BenchmarkStateType;

    const finalState = await graph.invoke(initialState, { recursionLimit: 100 });

    expect(finalState.errors).toEqual([]);
    expect(finalState.results).toHaveLength(3);

    const byId = Object.fromEntries(finalState.results.map(r => [r.evalId, r]));
    expect(byId['e2e-exact'].judge).toMatchObject({ score: 100, passed: true });
    expect(byId['e2e-judged'].judge).toMatchObject({ score: 90, passed: true });
    expect(byId['e2e-artifact'].judge).toBeUndefined();
    expect(judgeInvoke).toHaveBeenCalledTimes(1);

    // Export layout: <model>/<evalId>/<timestamp>.json, plus artifact-<timestamp>.html for html-iframe evals
    const modelDir = path.join(outputDir, 'fake-model');
    for (const evalId of ['e2e-exact', 'e2e-judged', 'e2e-artifact']) {
      const files = await fs.readdir(path.join(modelDir, evalId));
      expect(files.filter(f => f.endsWith('.json'))).toHaveLength(1);
    }
    const artifactDir = path.join(modelDir, 'e2e-artifact');
    const artifactFiles = (await fs.readdir(artifactDir)).filter(f => f.startsWith('artifact-'));
    expect(artifactFiles).toHaveLength(1);
    expect(await fs.readFile(path.join(artifactDir, artifactFiles[0]), 'utf-8')).toBe('<div>hello</div>');
    const artifactJsonFile = (await fs.readdir(artifactDir)).find(f => f.endsWith('.json'))!;
    const artifactRun = JSON.parse(await fs.readFile(path.join(artifactDir, artifactJsonFile), 'utf-8'));
    expect(artifactRun.artifactFilename).toBe(artifactFiles[0]);
  });

  it('skips an invalid eval file, runs the rest, and records a judge failure as judgeError', async () => {
    jest.spyOn(console, 'warn').mockImplementation(() => {});
    judgeInvoke.mockRejectedValueOnce(new Error('judge unavailable'));
    const filesWithBroken = new Map([...EVAL_FILES, ['broken.eval', 'id: "broken"\ngrading_type: "regex"']]);

    const graph = buildBenchmarkGraph({
      // SAFETY: Only readdir/readFile are used by loadEvalsNode.
      fs: {
        readdir: async () => [...filesWithBroken.keys()],
        readFile: async (filePath: string) => filesWithBroken.get(path.basename(filePath)),
      } as any,
      // SAFETY: Only stream() is used by runGenerationNode.
      targetModelFactory: fakeTargetModelFactory as any,
      // SAFETY: Only withStructuredOutput().invoke() is used by runJudgeNode.
      judgeModelFactory: fakeJudgeModelFactory as any,
    });

    // SAFETY: Partial initial state, matching what src/index.ts passes to invoke().
    const initialState = {
      targetModel: 'fake-model',
      isParallel,
      config: {
        targetEndpoint: { baseUrl: 'http://target.invalid/v1' },
        evaluatorEndpoint: { baseUrl: 'http://judge.invalid/v1', modelName: 'judge' },
        outputDir,
        defaultTemperature: 0,
      },
      testCases: [],
      currentEvalIndex: 0,
      results: [],
      errors: [],
    } satisfies Partial<BenchmarkStateType> as BenchmarkStateType;

    const finalState = await graph.invoke(initialState, { recursionLimit: 100 });

    expect(finalState.errors).toHaveLength(1);
    expect(finalState.errors[0]).toContain('[broken.eval] Skipped: invalid eval');
    expect(finalState.results.map(r => r.evalId).sort()).toEqual(['e2e-artifact', 'e2e-exact', 'e2e-judged']);

    const judgedDir = path.join(outputDir, 'fake-model', 'e2e-judged');
    const [judgedFile] = await fs.readdir(judgedDir);
    const judgedRun = JSON.parse(await fs.readFile(path.join(judgedDir, judgedFile), 'utf-8'));
    // Existing fields keep their names and types; judgeError and tokensEstimated are additive
    expect(judgedRun.judge).toMatchObject({ score: 0, passed: false, judgeError: true });
    expect(judgedRun.judge.reasoning).toEqual(expect.any(String));
    expect(judgedRun.metrics).toMatchObject({ inputTokens: 5, outputTokens: 3, tokensEstimated: false });
  });
});
