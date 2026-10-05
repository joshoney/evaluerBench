import * as fs from 'fs/promises';
import * as path from 'path';
import { BenchmarkStateType } from '../state';
import { Client } from 'langsmith';

export interface RunSummary {
  attempted: number;   // graded evals that were run, minus judge errors
  graded: number;      // evals that received a real verdict
  passed: number;
  judgeErrors: number; // judge model failures, excluded from both rates
  passRateGraded: number | null;
  passRateAttempted: number | null;
}

/**
 * Pass-rate over two denominators: evals that received a verdict, and every graded
 * eval that was attempted (a timeout or generation error counts as a failure).
 * Judge-model failures are excluded from both, since they say nothing about the model.
 */
export function computeRunSummary(state: BenchmarkStateType): RunSummary {
  const gradedIds = new Set(
    state.testCases.filter(t => t.is_graded && t.grading_type !== 'none').map(t => t.id)
  );
  const judgeErrors = state.results.filter(r => gradedIds.has(r.evalId) && r.judge?.judgeError).length;
  const verdicts = state.results.filter(r => gradedIds.has(r.evalId) && r.judge && !r.judge.judgeError);
  const passed = verdicts.filter(r => r.judge?.passed).length;
  const attempted = gradedIds.size - judgeErrors;
  const rate = (denominator: number) =>
    denominator > 0 ? Number(((passed / denominator) * 100).toFixed(1)) : null;

  return {
    attempted,
    graded: verdicts.length,
    passed,
    judgeErrors,
    passRateGraded: rate(verdicts.length),
    passRateAttempted: rate(attempted),
  };
}

export async function exportResultsNode(state: BenchmarkStateType) {
  const baseOutputDir = path.resolve(process.cwd(), state.config.outputDir);
  
  // 1. Generate safe names for the model folder
  const safeModelName = state.targetModel.replace(/[^a-zA-Z0-9.-]/g, '-');
  const modelDirPath = path.join(baseOutputDir, safeModelName);

  // 2. Create the dedicated folder for this model
  await fs.mkdir(modelDirPath, { recursive: true });

  const validResults = state.results.filter(r => r.metrics && !r.error);
  const totalTests = state.results.length;

  if (process.env.LANGCHAIN_API_KEY && process.env.LANGCHAIN_TRACING_V2 === 'true') {
    console.log(`\n🔗 LangSmith tracing enabled. Generating public trace URLs...`);
    try {
      const client = new Client();
      
      console.log(`   ⏳ Waiting for traces to sync with LangSmith...`);
      await new Promise(resolve => setTimeout(resolve, 3000)); // 3 second delay for background uploads
      
      for (const result of validResults) {
        if (result.traceId) {
          try {
            // Delay to prevent 429 Too Many Requests from LangSmith rate limits
            await new Promise(resolve => setTimeout(resolve, 500));
            let shareUrl;
            try {
              // The new langsmith SDK handles its own retries natively.
              // If it succeeds but a previous retry also succeeded, it throws 409.
              shareUrl = await client.shareRun(result.traceId);
            } catch (err: any) {
              if (err.status === 409 || err.message?.includes('already shared')) {
                // Already shared: fetch the existing link instead
                shareUrl = await client.readRunSharedLink(result.traceId);
              } else {
                throw err;
              }
            }
            result.traceUrl = shareUrl;
          } catch (e: any) {
            console.warn(`   ⚠️ Failed to share trace for ${result.evalId}:`);
            console.warn(e);
          }
        }
      }
    } catch (e: any) {
      console.warn(`⚠️ Failed to initialize LangSmith Client: ${e.message}`);
    }
  }

  // 3. Write individual JSON files for each eval and export HTML Artifacts
  let artifactCount = 0;
  for (const result of state.results) {
    const runTimestamp = new Date().toISOString();
    const safeTimestamp = runTimestamp.replace(/[:.]/g, '-').slice(0, 19);

    // Create the dedicated folder for this specific eval ID
    const evalDirPath = path.join(modelDirPath, result.evalId);
    await fs.mkdir(evalDirPath, { recursive: true });

    let artifactFilename: string | undefined;

    // Save artifact if applicable
    if (result.display_type === 'html-iframe' && result.rawOutput && !result.error) {
      artifactFilename = `artifact-${safeTimestamp}.html`;
      const artifactPath = path.join(evalDirPath, artifactFilename);
      await fs.writeFile(artifactPath, result.rawOutput, 'utf-8');
      artifactCount++;
    }

    // Save the completely isolated run result (no attempts stacking)
    const runResult: any = {
      runTimestamp,
      executionMode: state.isParallel ? 'parallel-map-reduce' : 'sequential-loop',
      evalId: result.evalId,
      evalName: result.evalName,
      category: result.category,
      tags: result.tags,
      modelName: result.modelName,
      prompt: result.prompt,
      rawOutput: result.rawOutput,
      display_type: result.display_type,
      artifactFilename, // Link the HTML file if it was created
      traceId: result.traceId,
      traceUrl: result.traceUrl,
      error: result.error,
      metrics: result.metrics,
      judge: result.judge
    };
    
    const evalFilePath = path.join(evalDirPath, `${safeTimestamp}.json`);
    await fs.writeFile(evalFilePath, JSON.stringify(runResult, null, 2), 'utf-8');
  }
  
  // Calculate current run metrics for console
  const avgTps = validResults.length > 0
    ? validResults.reduce((acc, r) => acc + r.metrics!.tokensPerSecond, 0) / validResults.length
    : 0;

  const summary = computeRunSummary(state);
  const formatRate = (rate: number | null) => (rate === null ? 'N/A' : `${rate}%`);

  console.log(`\n🎉 Benchmarking complete!`);
  console.log(`📊 Current Run Summary: ${validResults.length}/${totalTests} successful | Avg TPS: ${avgTps.toFixed(1)}`);
  console.log(`   Pass rate (graded):    ${formatRate(summary.passRateGraded)} (${summary.passed}/${summary.graded})`);
  console.log(`   Pass rate (attempted): ${formatRate(summary.passRateAttempted)} (${summary.passed}/${summary.attempted}, timeouts/errors count as failures)`);
  if (summary.judgeErrors > 0) {
    console.log(`   ⚠️  ${summary.judgeErrors} judge error(s) excluded from both rates (judge.judgeError = true)`);
  }
  console.log(`📁 Exported ${state.results.length} result file(s) to: ${modelDirPath}`);
  if (artifactCount > 0) {
    console.log(`🖼️  Extracted ${artifactCount} visual artifact(s) for browser testing.`);
  }
  console.log();

  return {};
}