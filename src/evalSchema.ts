import { z } from 'zod';

export const GRADING_TYPES = ['exact-match', 'regex', 'llm-judge', 'none'] as const;
export const DISPLAY_TYPES = ['text', 'code', 'html-iframe'] as const;
export const DEFAULT_PASS_THRESHOLD = 70;

/**
 * Contract for a single *.eval YAML file. Unknown keys are rejected so a typo
 * (e.g. `grading_typ`) fails loudly instead of silently falling back to defaults.
 */
export const EvalTestCaseSchema = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1).optional(),
    category: z.string().min(1).default('general'),
    tags: z.array(z.string()).default([]),
    temperature_override: z.number().min(0).max(2).optional(),
    prompt: z.string().min(1),
    is_graded: z.boolean().default(true),
    grading_type: z.enum(GRADING_TYPES).default('llm-judge'),
    reference_answer: z.string().optional(),
    judge_prompt: z.string().optional(),
    pass_threshold: z.number().min(0).max(100).optional(),
    display_type: z.enum(DISPLAY_TYPES).optional(),
    timeout_ms: z.number().int().positive().optional(),
  })
  .strict()
  .superRefine((evalCase, ctx) => {
    const needsReference = evalCase.grading_type === 'exact-match' || evalCase.grading_type === 'regex';
    if (needsReference && !evalCase.reference_answer) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['reference_answer'],
        message: `reference_answer is required when grading_type is "${evalCase.grading_type}"`,
      });
    }
    if (evalCase.grading_type === 'regex' && evalCase.reference_answer) {
      try {
        new RegExp(evalCase.reference_answer, 'i');
      } catch (regexError: any) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['reference_answer'],
          message: `reference_answer is not a valid regex: ${regexError.message}`,
        });
      }
    }
    if (evalCase.grading_type === 'none' && evalCase.is_graded) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['is_graded'],
        message: 'grading_type "none" requires is_graded: false',
      });
    }
  })
  .transform(evalCase => ({ ...evalCase, name: evalCase.name ?? evalCase.id }));

/** Formats Zod issues as `field: message; field: message` for console output. */
export function formatEvalIssues(error: z.ZodError): string {
  return error.issues
    .map(issue => `${issue.path.length > 0 ? issue.path.join('.') : '(root)'}: ${issue.message}`)
    .join('; ');
}
