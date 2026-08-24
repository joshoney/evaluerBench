import { ChatOpenAI } from '@langchain/openai';
import { z } from 'zod';
import { JudgeEvaluation } from '../types';
import { BenchmarkStateType } from '../state';

// 1. Define the strict output contract for the Judge LLM
const JudgeScoreSchema = z.object({
  score: z.number()
    .min(0).max(100)
    .describe('The evaluation score from 0 to 100 based on the rubric.'),
  passed: z.boolean()
    .describe('True if the response meets acceptable standards or passes the test, False otherwise.'),
  reasoning: z.string()
    .describe('Detailed explanation of why this score was given, citing specific flaws or merits in the output.')
});

export async function runJudgeNode(
  state: BenchmarkStateType,
  modelFactory: (config: any) => any = (config) => new ChatOpenAI(config)
) {
  // Grab the current result to judge from the state based on our index
  const currentResult = state.results[state.currentJudgeIndex];
  if (!currentResult || currentResult.error) {
    // Skip grading if generation failed or errored out, but advance index
    return { currentJudgeIndex: state.currentJudgeIndex + 1 };
  }

  // Find the corresponding *.eval configuration
  const testCase = state.testCases.find(t => t.id === currentResult.evalId);
  if (!testCase || !testCase.is_graded) {
    return { currentJudgeIndex: state.currentJudgeIndex + 1 };
  }

  let evaluation: JudgeEvaluation;

  // ---------------------------------------------------------
  // FAST PATH 1: Exact Match (0 tokens, 0ms latency)
  // ---------------------------------------------------------
  if (testCase.grading_type === 'exact-match' && testCase.reference_answer) {
    const passed = currentResult.rawOutput.trim() === testCase.reference_answer.trim();
    evaluation = {
      score: passed ? 100 : 0,
      passed,
      reasoning: `Exact match evaluation: Expected "${testCase.reference_answer}", got "${currentResult.rawOutput.trim()}".`
    };
    return { 
      results: [{ evalId: currentResult.evalId, judge: evaluation }],
      currentJudgeIndex: state.currentJudgeIndex + 1 
    };
  }

  // ---------------------------------------------------------
  // FAST PATH 2: Regex Match (0 tokens, 0ms latency)
  // ---------------------------------------------------------
  if (testCase.grading_type === 'regex' && testCase.reference_answer) {
    const regex = new RegExp(testCase.reference_answer, 'i');
    const passed = regex.test(currentResult.rawOutput);
    evaluation = {
      score: passed ? 100 : 0,
      passed,
      reasoning: `Regex evaluation against pattern /${testCase.reference_answer}/i.`
    };
    return { 
      results: [{ evalId: currentResult.evalId, judge: evaluation }],
      currentJudgeIndex: state.currentJudgeIndex + 1 
    };
  }

  // ---------------------------------------------------------
  // LLM-AS-A-JUDGE PATH (Structured Output)
  // ---------------------------------------------------------
  try {
    // Initialize the evaluator model using the SEPARATE config endpoint
    const judgeModel = modelFactory({
      modelName: state.config.evaluatorEndpoint.modelName,
      temperature: 0,
      apiKey: state.config.evaluatorEndpoint.apiKey || 'not-needed-for-local',
      configuration: {
        baseURL: state.config.evaluatorEndpoint.baseUrl,
      },
    }).withStructuredOutput(JudgeScoreSchema, { 
      name: 'evaluate_response',
      strict: true 
    });

    // Build the contextual grading prompt
    const systemPrompt = `You are an expert AI software evaluator. Your job is to grade the output of a language model against a specific prompt and scoring rubric. Be critical, objective, and precise.`;
    
    const userPrompt = `
[PROMPT SENT TO MODEL]
${testCase.prompt}

[MODEL OUTPUT UNDER TEST]
${currentResult.rawOutput}

${testCase.reference_answer ? `[REFERENCE ANSWER]\n${testCase.reference_answer}\n` : ''}

[GRADING RUBRIC / INSTRUCTIONS]
${testCase.judge_prompt || 'Evaluate the output for accuracy, completeness, and formatting.'}
    `.trim();

    // Execute structured grading
    const structuredResponse = await judgeModel.invoke([
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt }
    ]);

    evaluation = {
      score: structuredResponse.score,
      passed: structuredResponse.passed,
      reasoning: structuredResponse.reasoning,
    };

  } catch (error: any) {
    // Fallback if the judge fails to respond or parse
    evaluation = {
      score: 0,
      passed: false,
      reasoning: `Judge model failed to evaluate: ${error.message}`,
    };
  }

  // Return ONLY the slice of state we are updating. 
  // The ID-Merge reducer will attach this 'judge' object to the correct existing result!
  return {
    results: [{
      evalId: currentResult.evalId,
      judge: evaluation
    }],
    currentJudgeIndex: state.currentJudgeIndex + 1
  };
}