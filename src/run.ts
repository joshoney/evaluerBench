import { buildBenchmarkGraph, GraphDeps } from './graph';
import { BenchmarkStateType, mergeResults } from './state';
import { exportResults } from './nodes/export';
import { EvalResult, EvalTestCase } from './types';

/**
 * Machine-readable progress line printed to stdout after each eval finishes generation
 * (success, timeout or error), e.g. `EVALUERBENCH_PROGRESS {"completed":3,"total":49}`.
 * main.py parses it to report progress to its caller.
 */
export const PROGRESS_PREFIX = 'EVALUERBENCH_PROGRESS';

export function formatProgressLine(completed: number, total: number): string {
  return `${PROGRESS_PREFIX} ${JSON.stringify({ completed, total })}`;
}

const GENERATION_NODES = new Set(['generate', 'generate_worker']);

// The parts of a node update the tracker reads. Updates come from our own nodes.
interface NodeUpdate {
  testCases?: EvalTestCase[];
  results?: EvalResult[];
  errors?: string[];
}

/**
 * Follows the graph's per-node updates as they stream in. It counts finished
 * generations for the progress line and keeps its own merged copy of the results,
 * because in parallel mode the graph state only advances once every worker of a step
 * has finished, which is too late to save anything on cancellation.
 */
export class RunTracker {
  completed = 0;
  private testCases: EvalTestCase[] = [];
  private results: EvalResult[] = [];
  private errors: string[] = [];

  constructor(private readonly initialState: BenchmarkStateType) {}

  get total(): number {
    return this.testCases.length;
  }

  /** Applies one node's update. Returns true when a generation just finished. */
  apply(nodeName: string, update: NodeUpdate | null | undefined): boolean {
    if (update?.testCases) this.testCases = update.testCases;
    if (update?.results) this.results = mergeResults(this.results, update.results);
    if (update?.errors) this.errors = this.errors.concat(update.errors);
    if (!GENERATION_NODES.has(nodeName)) return false;
    this.completed++;
    return true;
  }

  /** State to export on cancellation: every result generated so far, judged or not. */
  snapshot(): BenchmarkStateType {
    return {
      ...this.initialState,
      testCases: this.testCases,
      results: this.results,
      errors: this.errors,
    };
  }
}

export interface RunOptions {
  deps?: GraphDeps;
  // Aborting it stops the run (no new evals start) and exports what was generated.
  cancelSignal?: AbortSignal;
  // Where progress lines go. Defaults to stdout.
  writeProgress?: (line: string) => void;
}

export interface RunOutcome {
  state: BenchmarkStateType;
  cancelled: boolean;
}

/**
 * Runs the benchmark graph, printing a progress line per finished generation. If
 * `cancelSignal` aborts, the graph is stopped and every result generated so far is
 * exported in the normal layout with `"cancelled": true`. Results the normal export
 * node already wrote are not written again.
 */
export async function runBenchmark(initialState: BenchmarkStateType, options: RunOptions = {}): Promise<RunOutcome> {
  const writeProgress = options.writeProgress ?? ((line: string) => { process.stdout.write(`${line}\n`); });
  const written = new Set<string>();
  let normalExport: Promise<unknown> | undefined;

  const graph = buildBenchmarkGraph({
    ...options.deps,
    exportNode: (state) => {
      normalExport = exportResults(state, { written });
      return normalExport.then(() => ({}));
    },
  });

  const tracker = new RunTracker(initialState);
  const graphAbort = new AbortController();
  const cancelSignal = options.cancelSignal;
  const isCancelled = () => cancelSignal?.aborted === true;
  const onCancel = () => graphAbort.abort(new Error('evaluerBench run cancelled'));
  if (isCancelled()) onCancel();
  cancelSignal?.addEventListener('abort', onCancel, { once: true });

  let finalState: BenchmarkStateType | undefined;
  try {
    const stream = await graph.stream(initialState, {
      recursionLimit: 1000,
      streamMode: ['updates', 'values'],
      signal: graphAbort.signal,
    });
    for await (const [mode, chunk] of stream) {
      if (isCancelled()) break;
      if (mode === 'values') {
        // SAFETY: "values" chunks are the full graph state.
        finalState = chunk as BenchmarkStateType;
        continue;
      }
      // SAFETY: "updates" chunks map each finished node's name to the update it returned.
      for (const [nodeName, update] of Object.entries(chunk as Record<string, NodeUpdate | null>)) {
        if (tracker.apply(nodeName, update)) {
          writeProgress(formatProgressLine(tracker.completed, tracker.total));
        }
      }
    }
  } catch (error) {
    if (!isCancelled()) throw error;
  } finally {
    cancelSignal?.removeEventListener('abort', onCancel);
  }

  if (!isCancelled()) {
    return { state: finalState ?? tracker.snapshot(), cancelled: false };
  }

  // If the normal export had already started, let it finish; its files are then skipped.
  await normalExport?.catch(() => undefined);
  const state = tracker.snapshot();
  await exportResults(state, { cancelled: true, written });
  return { state, cancelled: true };
}
