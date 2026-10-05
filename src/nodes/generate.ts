import { ChatOpenAI } from '@langchain/openai';
import { BenchmarkStateType } from '../state';
import { EvalResult } from '../types'
import { performance } from 'perf_hooks';
import { z } from 'zod';

export async function runGenerationNode(
  state: BenchmarkStateType,
  modelFactory: (config: any) => ChatOpenAI = (config) => new ChatOpenAI(config)
) {
  const currentTest = state.testCases[state.currentEvalIndex];
  
  if (!currentTest) {
    return { errors: [`No test case found at index ${state.currentEvalIndex}`] };
  }

  const endpointUrl = state.config.targetEndpoint.baseUrl;
  console.log(`\n🔄 [Test ${state.currentEvalIndex + 1}/${state.testCases.length}] Running "${currentTest.id}" against ${state.targetModel}...`);
  console.log(`🌐 Pinging server at: ${endpointUrl}`);

  const model = modelFactory({
    modelName: state.targetModel,
    temperature: currentTest.temperature_override ?? state.config.defaultTemperature,
    apiKey: state.config.targetEndpoint.apiKey || 'not-needed-for-local',
    configuration: {
      baseURL: endpointUrl,
    },
    streamUsage: true, 
  });

  const startTime = performance.now();
  let firstTokenTime: number | null = null;
  let rawOutput = '';
  let inputTokens = 0;
  let outputTokens = 0;

  const timeoutMs = currentTest.timeout_ms || 360000; 
  const controller = new AbortController();
  const timeoutId = setTimeout(() => {
    controller.abort(new Error(`Execution timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  try {
    let traceId: string | undefined;
    const stream = await model.stream(currentTest.prompt, { 
      signal: controller.signal,
      callbacks: [
        {
          handleLLMStart: (llm, prompts, runId) => {
            traceId = runId;
          },
        },
      ]
    });
    process.stdout.write(`💬 Streaming response:\n\x1b[90m`); // Start dim gray color for the stream

    for await (const chunk of stream) {
      const chunkContentParse = z.string().safeParse(chunk.content);
      // TTFT starts at the first chunk that carries text; role-only or usage-only
      // chunks some servers send first would otherwise understate it.
      if (firstTokenTime === null && chunkContentParse.success && chunkContentParse.data.length > 0) {
        firstTokenTime = performance.now();
      }

      if (chunkContentParse.success) {
        rawOutput += chunkContentParse.data;
        process.stdout.write(chunkContentParse.data);
      }

      if (chunk.usage_metadata) {
        inputTokens = chunk.usage_metadata.input_tokens;
        outputTokens = chunk.usage_metadata.output_tokens;
      }
    }

    process.stdout.write(`\x1b[0m\n`); // Reset console color and add a newline
    clearTimeout(timeoutId); // Clean up the timeout since we finished successfully

    const endTime = performance.now();
    const ttftMs = firstTokenTime ? (firstTokenTime - startTime) : 0;
    const totalLatencyMs = endTime - startTime;
    const generationTimeMs = firstTokenTime ? (endTime - firstTokenTime) : totalLatencyMs;

    if (currentTest.display_type === 'html-iframe' && rawOutput) {
      // 1. If the model returned literal escaped "\n" or "\t" strings, decode them
      rawOutput = rawOutput
        .replace(/\\n/g, '\n')
        .replace(/\\r/g, '\r')
        .replace(/\\t/g, '\t')
        .replace(/\\"/g, '"');

      // 2. Strip accidental markdown code block wrappers (e.g. ```html ... ```)
      rawOutput = rawOutput
        .replace(/^```[a-z]*\n?/i, '')
        .replace(/\n?```$/i, '')
        .trim();
    }

    // Fall back to a chars/4 estimate when the server reports no usage, and flag it
    let tokensEstimated = false;
    if (outputTokens === 0 && rawOutput.length > 0) {
      outputTokens = Math.max(1, Math.round(rawOutput.length / 4));
      tokensEstimated = true;
    }
    if (inputTokens === 0 && currentTest.prompt.length > 0) {
      inputTokens = Math.max(1, Math.round(currentTest.prompt.length / 4));
      tokensEstimated = true;
    }

    const tokensPerSecond = generationTimeMs > 0 
      ? Number((outputTokens / (generationTimeMs / 1000)).toFixed(2)) 
      : 0;

    console.log(`✅ Finished "${currentTest.id}" | TPS: ${tokensPerSecond} | Total Time: ${(totalLatencyMs/1000).toFixed(2)}s`);

    const testResult: EvalResult = {
      evalId: currentTest.id,
      evalName: currentTest.name,
      category: currentTest.category,
      tags: currentTest.tags,
      modelName: state.targetModel,
      prompt: currentTest.prompt,
      rawOutput,
      display_type: currentTest.display_type || 'text',
      traceId,
      metrics: {
        timeToFirstTokenMs: Number(ttftMs.toFixed(2)),
        tokensPerSecond,
        totalLatencyMs: Number(totalLatencyMs.toFixed(2)),
        inputTokens,
        outputTokens,
        tokensEstimated,
        timestamp: new Date().toISOString(),
      },
    };

    return {
      results: [testResult],
      currentEvalIndex: state.currentEvalIndex + 1,
    };

  } catch (error: any) {
    process.stdout.write(`\x1b[0m\n`); // Ensure color is reset if we crash mid-stream
    clearTimeout(timeoutId); // Clean up the timeout

    // Handle the timeout abort
    if (error.name === 'AbortError' || error.message.includes('timed out')) {
      console.error(`⏳ [TIMEOUT] Model stuck or took too long. Aborted "${currentTest.id}".`);
      
      const timeoutResult: EvalResult = {
        evalId: currentTest.id,
        evalName: currentTest.name,
        category: currentTest.category,
        tags: currentTest.tags,
        modelName: state.targetModel,
        prompt: currentTest.prompt,
        rawOutput: rawOutput + "\n\n[SYSTEM: Execution halted due to timeout]",
        display_type: currentTest.display_type || 'text',
        error: "TIMEOUT",
      };

      return {
        results: [timeoutResult],
        currentEvalIndex: state.currentEvalIndex + 1, // Skip to the next test
      };
    }

    console.error(`❌ [ERROR] Failed on "${currentTest.id}": ${error.message}`);
    if (error.cause) {
      console.error(`   Cause:`, JSON.stringify(error.cause, null, 2));
    }
    return {
      errors: [`[${currentTest.id}] Failed on ${state.targetModel} (${endpointUrl}): ${error.message}`],
      currentEvalIndex: state.currentEvalIndex + 1,
    };
  }
}