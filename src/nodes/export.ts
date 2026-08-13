import * as fs from 'fs/promises';
import * as path from 'path';
import { BenchmarkStateType } from '../state';
import { Client } from 'langsmith';

export async function exportResultsNode(state: BenchmarkStateType) {
  const baseOutputDir = path.resolve(process.cwd(), state.config.outputDir);
  
  // 1. Generate safe names for the run folder
  const safeModelName = state.targetModel.replace(/[^a-zA-Z0-9.-]/g, '-');
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const runFolderName = `run-${safeModelName}-${timestamp}`;
  const runDirPath = path.join(baseOutputDir, runFolderName);

  // 2. Create the dedicated folder for this specific benchmark run
  await fs.mkdir(runDirPath, { recursive: true });

  // 3. Calculate high-level summary metrics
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
            let shareUrl;
            try {
              // The new langsmith SDK handles its own retries natively.
              // If it succeeds but a previous retry also succeeded, it throws 409.
              shareUrl = await client.shareRun(result.traceId);
            } catch (err: any) {
              if (err.status === 409 || err.message?.includes('already shared')) {
                // If it's already shared, just retrieve the existing link!
                shareUrl = await client.readRunSharedLink(result.traceId);
              } else {
                throw err;
              }
            }
            result.traceUrl = shareUrl;
          } catch (e: any) {
            console.warn(`   ⚠️ Failed to share trace for ${result.evalId}:`);
            console.warn(e); // Dump the entire raw error object
          }
        }
      }
    } catch (e: any) {
      console.warn(`⚠️ Failed to initialize LangSmith Client: ${e.message}`);
    }
  }
  
  const avgTps = validResults.length > 0
    ? validResults.reduce((acc, r) => acc + r.metrics!.tokensPerSecond, 0) / validResults.length
    : 0;

  const avgTtft = validResults.length > 0
    ? validResults.reduce((acc, r) => acc + r.metrics!.timeToFirstTokenMs, 0) / validResults.length
    : 0;

  const gradedResults = state.results.filter(r => r.judge !== undefined);
  const passedCount = gradedResults.filter(r => r.judge?.passed).length;
  const passRate = gradedResults.length > 0 
    ? Number(((passedCount / gradedResults.length) * 100).toFixed(1)) 
    : null;

  // 4. Structure the clean web payload
  const webPayload = {
    meta: {
      modelName: state.targetModel,
      timestamp: new Date().toISOString(),
      executionMode: state.isParallel ? 'parallel-map-reduce' : 'sequential-loop',
      totalTests,
      errorCount: state.errors.length,
    },
    summary: {
      averageTokensPerSecond: Number(avgTps.toFixed(2)),
      averageTimeToFirstTokenMs: Number(avgTtft.toFixed(2)),
      passRatePercentage: passRate,
    },
    results: state.results,
    systemErrors: state.errors,
  };

  // 5. Write the primary JSON file into the run folder
  const jsonFilePath = path.join(runDirPath, 'bench.json');
  await fs.writeFile(jsonFilePath, JSON.stringify(webPayload, null, 2), 'utf-8');

  // 6. Export HTML Artifacts into the same run folder
  let artifactCount = 0;
  for (const result of validResults) {
    if (result.display_type === 'html-iframe' && result.rawOutput) {
      // Simplified artifact name since it's contained in the run folder
      const artifactName = `artifact-${result.evalId}.html`;
      const artifactPath = path.join(runDirPath, artifactName);
      await fs.writeFile(artifactPath, result.rawOutput, 'utf-8');
      artifactCount++;
    }
  }

  console.log(`\n🎉 Benchmarking complete!`);
  console.log(`📊 Summary: ${validResults.length}/${totalTests} successful | Avg TPS: ${avgTps.toFixed(1)} | Pass Rate: ${passRate ?? 'N/A'}%`);
  console.log(`📁 Output saved to folder: ${runDirPath}`);
  if (artifactCount > 0) {
    console.log(`🖼️  Extracted ${artifactCount} visual artifact(s) for browser testing.`);
  }
  console.log();

  return {};
}