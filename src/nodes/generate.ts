import { ChatOpenAI } from '@langchain/openai';
import { BenchmarkStateType } from '../state';
import { EvalResult } from '../types'
import { performance } from 'perf_hooks';

export async function runGenerationNode(state: BenchmarkStateType) {
  const currentTest = state.testCases[state.currentEvalIndex];
  
  if (!currentTest) {
    return { errors: [`No test case found at index ${state.currentEvalIndex}`] };
  }

  const endpointUrl = state.config.targetEndpoint.baseUrl;
  console.log(`\n🔄 [Test ${state.currentEvalIndex + 1}/${state.testCases.length}] Running "${currentTest.id}" against ${state.targetModel}...`);
  console.log(`🌐 Pinging server at: ${endpointUrl}`);

  const model = new ChatOpenAI({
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

  try {
    const stream = await model.stream(currentTest.prompt);

    for await (const chunk of stream) {
      if (firstTokenTime === null) {
        firstTokenTime = performance.now();
        console.log(`⚡ First token received in ${(firstTokenTime - startTime).toFixed(0)}ms... streaming response...`);
      }

      if (typeof chunk.content === 'string') {
        rawOutput += chunk.content;
      }

      if (chunk.usage_metadata) {
        inputTokens = chunk.usage_metadata.input_tokens;
        outputTokens = chunk.usage_metadata.output_tokens;
      }
    }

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
    
    if (outputTokens === 0 && rawOutput.length > 0) {
      outputTokens = Math.max(1, Math.round(rawOutput.length / 4));
    }
    if (inputTokens === 0 && currentTest.prompt.length > 0) {
      inputTokens = Math.max(1, Math.round(currentTest.prompt.length / 4));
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
      metrics: {
        timeToFirstTokenMs: Number(ttftMs.toFixed(2)),
        tokensPerSecond,
        totalLatencyMs: Number(totalLatencyMs.toFixed(2)),
        inputTokens,
        outputTokens,
        timestamp: new Date().toISOString(),
      },
    };

    return {
      results: [testResult],
      currentEvalIndex: state.currentEvalIndex + 1,
    };

  } catch (error: any) {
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