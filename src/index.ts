import { Command } from 'commander';
import { loadRuntimeConfig } from './config';
import { runBenchmark } from './run';
import { BenchmarkStateType } from './state';

const program = new Command();

program
  .name('evaluerBench')
  .description('Automated LangGraph/LangChain LLM Evaluation and Benchmarking Tool')
  .argument('<modelName>', 'Name of the target model to evaluate (e.g., llama3:8b, mistral-nemo)')
  .option('-p, --parallel', 'Execute benchmark nodes concurrently using LangGraph Map-Reduce', false)
  .option('-c, --config <path>', 'Path to custom config.json file', './config.json')
  .option('-e, --eval <id>', 'Run a specific eval by its ID')
  .option('-o, --output <dir>', 'Directory to write results to (overrides outputDir in config.json)')
  .action(async (modelName: string, options: { parallel: boolean; config: string; eval?: string; output?: string }) => {
    console.log(`\n🚀 Starting evaluerBench for model: [${modelName}]`);
    console.log(`⚙️  Mode: ${options.parallel ? 'Parallel (Map-Reduce)' : 'Sequential (Low-Throughput Loop)'}`);

    // 1. Load system configuration and secrets
    const config = loadRuntimeConfig(options.config);
    if (options.output) {
      config.outputDir = options.output;
    }

    // 2. Define the initial state seed
    const initialState: Partial<BenchmarkStateType> = {
      targetModel: modelName,
      isParallel: options.parallel,
      config: config,
      targetEvalId: options.eval,
      testCases: [],
      currentEvalIndex: 0,
      results: [],
      errors: [],
    };

    // 3. SIGTERM / SIGINT: stop starting new evals, save what was generated, then
    // exit 143 / 130. Repeated signals are ignored while the results are being saved.
    const cancel = new AbortController();
    let exitCodeOnCancel = 0;
    const onSignal = (signal: NodeJS.Signals) => {
      if (cancel.signal.aborted) return;
      exitCodeOnCancel = signal === 'SIGTERM' ? 143 : 130;
      console.warn(`
🛑 Received ${signal}: stopping and saving completed results...`);
      cancel.abort();
    };
    process.on('SIGTERM', onSignal);
    process.on('SIGINT', onSignal);

    try {
      // 4. Run the graph
      // SAFETY: Partial seed; the graph's channel defaults fill in the rest.
      const outcome = await runBenchmark(initialState as BenchmarkStateType, { cancelSignal: cancel.signal });
      const finalState = outcome.state;

      if (outcome.cancelled) {
        // In-flight model requests keep the event loop alive, so exit explicitly
        process.exit(exitCodeOnCancel);
      }

      // Print any fatal system-level errors encountered during run
      if (finalState.errors && finalState.errors.length > 0) {
        console.warn(`
⚠️  Completed with ${finalState.errors.length} error(s):`);
        finalState.errors.forEach((err: string) => console.warn(`   - ${err}`));
      }

      // Exit non-zero so callers (e.g. the Python wrapper Crucible uses) see the failure
      if (finalState.errors.length > 0 || finalState.results.length === 0) {
        process.exitCode = 1;
      }

    } catch (error: any) {
      console.error(`
❌ Fatal Graph Execution Error:`, error);
      process.exit(1);
    }
  });

program.parse(process.argv);