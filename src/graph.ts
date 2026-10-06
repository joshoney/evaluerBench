import { StateGraph, START, END, Send } from '@langchain/langgraph';
import { BenchmarkState, BenchmarkStateType } from './state';
import { runGenerationNode } from './nodes/generate';
import { runJudgeNode } from './nodes/judge';
import { loadEvalsNode } from './nodes/loadEvals';
import { exportResultsNode } from './nodes/export';

/**
 * 1. Router: Fork Generation Execution Mode
 */
export function routeGenerationMode(state: BenchmarkStateType) {
  // Only skip to export when there is nothing to run. Load errors for individual
  // files are kept in state.errors but do not stop the valid evals from running.
  if (state.testCases.length === 0) {
    return "export";
  }

  if (state.isParallel) {
    // MAP PHASE: Dispatch a generation worker for each test case
    return state.testCases.map((_, index) => 
      new Send("generate_worker", {
        ...state,
        currentEvalIndex: index,
      })
    );
  } else {
    // SEQUENTIAL PHASE: Start the generation loop
    return "generate";
  }
}

/**
 * 2. Router: Evaluate Generation Loop Continuation
 */
export function shouldContinueGenLoop(state: BenchmarkStateType) {
  if (state.currentEvalIndex < state.testCases.length) {
    return "generate";
  } else {
    return "start_judging";
  }
}

/**
 * 3. Router: Fork Judging Execution Mode
 */
export function routeJudgeMode(state: BenchmarkStateType) {
  if (state.results.length === 0) {
    return "export";
  }

  if (state.isParallel) {
    // MAP PHASE: Dispatch a judge worker for each generated result
    return state.results.map((_, index) => 
      new Send("judge_worker", {
        ...state,
        currentJudgeIndex: index,
      })
    );
  } else {
    // SEQUENTIAL PHASE: Start the judge loop
    return "judge";
  }
}

/**
 * 4. Router: Evaluate Judging Loop Continuation
 */
export function shouldContinueJudgeLoop(state: BenchmarkStateType) {
  if (state.currentJudgeIndex < state.results.length) {
    return "judge";
  } else {
    return "export";
  }
}

/**
 * 5. Construct and Compile the Benchmark Graph
 */
export interface GraphDeps {
  fs?: Parameters<typeof loadEvalsNode>[1];
  targetModelFactory?: Parameters<typeof runGenerationNode>[1];
  judgeModelFactory?: Parameters<typeof runJudgeNode>[1];
  // Replaces the export node, e.g. so the CLI can share export bookkeeping with its
  // cancellation path (src/run.ts). Defaults to exportResultsNode.
  exportNode?: typeof exportResultsNode;
}

export function buildBenchmarkGraph(deps: GraphDeps = {}) {
  // LangGraph calls every node as node(state, config), so the injectable
  // dependencies are bound here instead of being passed as the second argument.
  const loadEvals = (state: BenchmarkStateType) => loadEvalsNode(state, deps.fs);
  const generate = (state: BenchmarkStateType) => runGenerationNode(state, deps.targetModelFactory);
  const judge = (state: BenchmarkStateType) => runJudgeNode(state, deps.judgeModelFactory);

  const workflow = new StateGraph(BenchmarkState)
    // Register all functional nodes
    .addNode("load_evals", loadEvals)
    .addNode("generate", generate)
    .addNode("generate_worker", generate)
    .addNode("start_judging", (_state) => ({})) // Pass-through sync node
    .addNode("judge", judge)
    .addNode("judge_worker", judge)
    .addNode("export", (state: BenchmarkStateType) => (deps.exportNode ?? exportResultsNode)(state))

    // Step 1: Always begin by loading YAML .eval files from disk
    .addEdge(START, "load_evals")

    // Step 2: Generation Phase Fork
    .addConditionalEdges("load_evals", routeGenerationMode, [
      "generate_worker",
      "generate",
      "export"
    ])

    // Generation Sequential Loop
    .addConditionalEdges("generate", shouldContinueGenLoop, [
      "generate",
      "start_judging"
    ])

    // Generation Parallel convergence
    .addEdge("generate_worker", "start_judging")

    // Step 3: Judging Phase Fork
    .addConditionalEdges("start_judging", routeJudgeMode, [
      "judge_worker",
      "judge",
      "export"
    ])

    // Judging Sequential Loop
    .addConditionalEdges("judge", shouldContinueJudgeLoop, [
      "judge",
      "export"
    ])

    // Judging Parallel convergence
    .addEdge("judge_worker", "export")

    // Step 4: Write structured JSON results and terminate
    .addEdge("export", END);

  return workflow.compile();
}