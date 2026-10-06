import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { runBenchmark, formatProgressLine, PROGRESS_PREFIX } from '../src/run';
import { exportResults, writeFileAtomic } from '../src/nodes/export';
import { BenchmarkStateType } from '../src/state';

// Progress lines and the SIGTERM/SIGINT path (src/run.ts) against fake models: the
// cancel signal stands in for the process signal handler in src/index.ts.

const evalFile = (id: string, prompt: string, gradingType = 'exact-match') => [
  `id: "${id}"`,
  `name: "${id}"`,
  'category: "logic"',
  'tags: []',
  `prompt: "${prompt}"`,
  'is_graded: true',
  `grading_type: "${gradingType}"`,
  'reference_answer: "ok"',
  // Short, so the timeout timer of a generation left hanging after cancellation
  // does not keep Jest alive
  'timeout_ms: 2000',
].join('\n');

const EVAL_FILES = new Map([
  ['a.eval', evalFile('run-a', 'prompt a')],
  ['b.eval', evalFile('run-b', 'prompt b')],
  ['c.eval', evalFile('run-c', 'prompt c')],
]);

const fakeFs = {
  readdir: async () => [...EVAL_FILES.keys()],
  readFile: async (filePath: string) => EVAL_FILES.get(path.basename(filePath)),
};

const never = () => new Promise<never>(() => {});

// Answers "ok" to every prompt except those listed as hanging (never finish) or failing.
const targetModelFactory = (hanging: string[] = [], failing: string[] = []) => () => ({
  stream: async (prompt: string) => {
    if (failing.includes(prompt)) throw new Error('connection refused');
    if (hanging.includes(prompt)) await never();
    return (async function* () {
      yield { content: 'ok', usage_metadata: { input_tokens: 5, output_tokens: 3 } };
    })();
  },
});

const judgeModelFactory = () => ({
  withStructuredOutput: () => ({ invoke: async () => ({ score: 90, passed: true, reasoning: 'ok' }) }),
});

// SAFETY: Partial initial state, matching what src/index.ts passes to runBenchmark().
const initialState = (outputDir: string, isParallel: boolean) => ({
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
}) satisfies Partial<BenchmarkStateType> as BenchmarkStateType;

async function readRuns(outputDir: string) {
  const modelDir = path.join(outputDir, 'fake-model');
  const runs = new Map<string, any>();
  for (const evalId of await fs.readdir(modelDir).catch(() => [])) {
    const files = await fs.readdir(path.join(modelDir, evalId));
    expect(files.filter(f => f.endsWith('.tmp'))).toEqual([]);
    const jsonFiles = files.filter(f => f.endsWith('.json'));
    expect(jsonFiles).toHaveLength(1);
    runs.set(evalId, JSON.parse(await fs.readFile(path.join(modelDir, evalId, jsonFiles[0]), 'utf-8')));
  }
  return runs;
}

let outputDir: string;

beforeEach(async () => {
  outputDir = await fs.mkdtemp(path.join(os.tmpdir(), 'evaluerbench-run-'));
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(process.stdout, 'write').mockImplementation(() => true);
});

afterEach(async () => {
  jest.restoreAllMocks();
  await fs.rm(outputDir, { recursive: true, force: true });
});

it('formats progress lines as a prefix plus single-line JSON', () => {
  expect(formatProgressLine(3, 49)).toBe('EVALUERBENCH_PROGRESS {"completed":3,"total":49}');
  expect(PROGRESS_PREFIX).toBe('EVALUERBENCH_PROGRESS');
});

describe.each([
  ['sequential', false],
  ['parallel', true],
])('runBenchmark (%s)', (_mode, isParallel) => {
  it('prints one progress line per finished generation, including failed ones', async () => {
    const lines: string[] = [];
    const outcome = await runBenchmark(initialState(outputDir, isParallel), {
      // SAFETY: Only readdir/readFile are used by loadEvalsNode.
      deps: { fs: fakeFs as any, targetModelFactory: targetModelFactory([], ['prompt b']) as any, judgeModelFactory: judgeModelFactory as any },
      writeProgress: line => lines.push(line),
    });

    expect(outcome.cancelled).toBe(false);
    expect(outcome.state.results).toHaveLength(2);
    expect(outcome.state.errors).toHaveLength(1);
    expect(lines).toEqual([1, 2, 3].map(n => formatProgressLine(n, 3)));
    const runs = await readRuns(outputDir);
    expect([...runs.keys()].sort()).toEqual(['run-a', 'run-c']);
    expect(runs.get('run-a').cancelled).toBeUndefined();
    expect(runs.get('run-a').judge).toMatchObject({ passed: true });
  });

  it('on cancellation stops the run and saves the generated results, unjudged, marked cancelled', async () => {
    const cancel = new AbortController();
    const lines: string[] = [];
    const outcome = await runBenchmark(initialState(outputDir, isParallel), {
      // SAFETY: Only readdir/readFile are used by loadEvalsNode.
      deps: { fs: fakeFs as any, targetModelFactory: targetModelFactory(['prompt b']) as any, judgeModelFactory: judgeModelFactory as any },
      cancelSignal: cancel.signal,
      writeProgress: line => {
        lines.push(line);
        // Sequential: a finished, then b hangs. Parallel: a and c finished, b hangs.
        if (lines.length === (isParallel ? 2 : 1)) setTimeout(() => cancel.abort(), 10);
      },
    });

    expect(outcome.cancelled).toBe(true);
    const runs = await readRuns(outputDir);
    const expected = isParallel ? ['run-a', 'run-c'] : ['run-a'];
    expect([...runs.keys()].sort()).toEqual(expected);
    for (const evalId of expected) {
      expect(runs.get(evalId)).toMatchObject({ evalId, cancelled: true, rawOutput: 'ok' });
      expect(runs.get(evalId).judge).toBeUndefined();
      expect(runs.get(evalId).metrics).toMatchObject({ outputTokens: 3 });
    }
  });
});

it('on cancellation during judging keeps the verdicts already given', async () => {
  const cancel = new AbortController();
  let judgeCalls = 0;
  const outcome = await runBenchmark(initialState(outputDir, false), {
    deps: {
      // SAFETY: Only readdir/readFile are used by loadEvalsNode.
      fs: {
        readdir: async () => ['a.eval', 'b.eval'],
        readFile: async (filePath: string) => evalFile(path.basename(filePath, '.eval') === 'a' ? 'run-a' : 'run-b',
          `prompt ${path.basename(filePath, '.eval')}`, 'llm-judge'),
      } as any,
      // SAFETY: Only stream() is used by runGenerationNode.
      targetModelFactory: targetModelFactory() as any,
      // SAFETY: Only withStructuredOutput().invoke() is used by runJudgeNode.
      judgeModelFactory: (() => ({
        withStructuredOutput: () => ({
          invoke: async () => {
            judgeCalls++;
            if (judgeCalls === 1) return { score: 80, passed: true, reasoning: 'good' };
            setTimeout(() => cancel.abort(), 10);
            return never();
          },
        }),
      })) as any,
    },
    cancelSignal: cancel.signal,
    writeProgress: () => {},
  });

  expect(outcome.cancelled).toBe(true);
  const runs = await readRuns(outputDir);
  expect(runs.get('run-a')).toMatchObject({ cancelled: true, judge: { score: 80, passed: true } });
  expect(runs.get('run-b').cancelled).toBe(true);
  expect(runs.get('run-b').judge).toBeUndefined();
});

describe('export file writes', () => {
  it('writeFileAtomic replaces the target and leaves no temp file', async () => {
    const target = path.join(outputDir, 'run.json');
    await writeFileAtomic(target, '{"v":1}');
    await writeFileAtomic(target, '{"v":2}');
    expect(await fs.readFile(target, 'utf-8')).toBe('{"v":2}');
    expect(await fs.readdir(outputDir)).toEqual(['run.json']);
  });

  it('skips results already written by an earlier export in the same run', async () => {
    const state = {
      ...initialState(outputDir, false),
      results: [{ evalId: 'run-a', evalName: 'a', category: 'logic', tags: [], modelName: 'fake-model', prompt: 'p', rawOutput: 'ok' }],
    } satisfies BenchmarkStateType;
    const written = new Set<string>();
    await exportResults(state, { written });
    await exportResults(state, { written, cancelled: true });

    const runs = await readRuns(outputDir);
    expect(runs.get('run-a').cancelled).toBeUndefined();
  });
});
