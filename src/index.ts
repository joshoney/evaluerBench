import { Command } from 'commander';
import { loadRuntimeConfig } from './config';
import { buildBenchmarkGraph } from './graph';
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

    // 2. Build the compiled LangGraph StateGraph
    const workflow = buildBenchmarkGraph();

    // 3. Define the initial state seed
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

    try {
      // 4. Run the graph
      const finalState = await workflow.invoke(initialState, {recursionLimit: 1000});

      // Print any fatal system-level errors encountered during run
      if (finalState.errors && finalState.errors.length > 0) {
        console.warn(`\n⚠️  Completed with ${finalState.errors.length} error(s):`);
        finalState.errors.forEach((err: string) => console.warn(`   - ${err}`));
      }

      // Exit non-zero so callers (e.g. the Python wrapper Crucible uses) see the failure
      if (finalState.errors.length > 0 || finalState.results.length === 0) {
        process.exitCode = 1;
      }

    } catch (error: any) {
      console.error(`\n❌ Fatal Graph Execution Error:`, error);
      process.exit(1);
    }
  });

program.parse(process.argv);