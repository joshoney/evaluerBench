import { StateGraph, START, END, Send } from '@langchain/langgraph';
import { BenchmarkState, BenchmarkStateType } from './state';
import { runGenerationNode } from './nodes/generate';
import { runJudgeNode } from './nodes/judge';
import { loadEvalsNode } from './nodes/loadEvals';
import { exportResultsNode } from './nodes/export';

/**
 * 1. Composite Worker Node for Parallel Map-Reduce Execution
 * Wraps generation and judging into an atomic worker so parallel branches
 * don't need intermediate routing edges.
 */
async function runParallelWorker(state: BenchmarkStateType) {
  // Execute generation for the specific index assigned to this worker
  const genUpdates = await runGenerationNode(state);
  
  // Merge generation updates into a local state slice for the judge
  const intermediateState = { ...state, ...genUpdates };
  const judgeUpdates = await runJudgeNode(intermediateState);
  
  // Return the graded result; our ID-Merge reducer will aggregate all workers safely
  return {
    results: judgeUpdates.results || genUpdates.results || [],
  };
}

/**
 * 2. Router: Fork between Sequential Loop and Parallel Map-Reduce
 */
function routeExecutionMode(state: BenchmarkStateType) {
  // SAFETY GUARD: If loading failed or no eval files exist, skip directly to export
  if (state.errors.length > 0 || state.testCases.length === 0) {
    return "export";
  }

  if (state.isParallel) {
    // MAP PHASE: Use the Send API to dispatch an isolated worker for each test case
    return state.testCases.map((_, index) => 
      new Send("eval_worker", {
        ...state,
        currentEvalIndex: index,
      })
    );
  } else {
    // SEQUENTIAL PHASE: Start the cyclic loop at index 0
    return "generate";
  }
}

/**
 * 3. Router: Evaluate Loop Continuation in Sequential Mode
 */
function shouldContinueLoop(state: BenchmarkStateType) {
  if (state.currentEvalIndex < state.testCases.length) {
    return "generate"; // Loop back to process the next test case in the queue
  } else {
    return "export";   // All tests complete; proceed to file export
  }
}

/**
 * 4. Construct and Compile the Benchmark Graph
 */
export function buildBenchmarkGraph() {
  const workflow = new StateGraph(BenchmarkState)
    // Register all functional nodes
    .addNode("load_evals", loadEvalsNode)
    .addNode("generate", runGenerationNode)
    .addNode("judge", runJudgeNode)
    .addNode("eval_worker", runParallelWorker)
    .addNode("export", exportResultsNode)

    // Step 1: Always begin by loading YAML .eval files from disk
    .addEdge(START, "load_evals")

    // Step 2: Dynamic Fork based on CLI configuration
    .addConditionalEdges("load_evals", routeExecutionMode, [
      "eval_worker",
      "generate",
      "export"
    ])

    // --- PATH A: SEQUENTIAL CYCLIC LOOP ---
    .addEdge("generate", "judge")
    .addConditionalEdges("judge", shouldContinueLoop, [
      "generate",
      "export"
    ])

    // --- PATH B: PARALLEL MAP-REDUCE ---
    // LangGraph waits for all Send() worker nodes to complete before triggering export
    .addEdge("eval_worker", "export")

    // Step 3: Write structured JSON for your personal site and terminate
    .addEdge("export", END);

  return workflow.compile();
}