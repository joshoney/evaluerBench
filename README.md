[![CI](https://github.com/joshoney/evaluerBench/actions/workflows/ci.yml/badge.svg)](https://github.com/joshoney/evaluerBench/actions/workflows/ci.yml)

# evaluerBench

A TypeScript [LangGraph](https://langchain-ai.github.io/langgraphjs/) benchmark that runs a suite of YAML `.eval` test cases against a local LLM behind any OpenAI-compatible endpoint (Ollama, vLLM, Lemonade, LM Studio), measures latency and throughput, and grades each answer by exact match, regex, or an LLM judge. I built it to compare quantized local models on my own hardware with the same rigor I'd apply to any other system under test: versioned test cases, schema-validated inputs, deterministic graders where possible, and one machine-readable result file per run. Published results: **[oney.dev/evals](https://oney.dev/evals)**.

## How it works

```mermaid
flowchart LR
    START([start]) --> load_evals
    load_evals -->|no valid evals| export
    load_evals -->|sequential| generate
    load_evals -.->|"parallel: Send() per eval"| generate_worker
    generate -->|next eval| generate
    generate -->|done| start_judging
    generate_worker --> start_judging
    start_judging -->|sequential| judge
    start_judging -.->|"parallel: Send() per result"| judge_worker
    start_judging -->|no results| export
    judge -->|next result| judge
    judge -->|done| export
    judge_worker --> export
    export --> END([end])
```

| Node | What it does |
|---|---|
| `load_evals` | Reads `evals/*.eval`, validates each file with a Zod schema, rejects duplicate ids. Invalid files are reported and skipped; the rest still run. |
| `generate` / `generate_worker` | Streams the prompt to the target model. Records time to first token (first non-empty chunk), tokens/sec over the generation window, total latency, and token counts. Enforces a per-eval timeout. |
| `judge` / `judge_worker` | `exact-match` and `regex` are graded locally at zero cost. `llm-judge` calls a separate evaluator model with Zod-enforced structured output. |
| `export` | Writes one JSON file per eval run (plus an HTML artifact for `html-iframe` evals) and prints a summary. |

## Quickstart

Requires Node.js 20+ (CI uses 24).

```bash
git clone https://github.com/joshoney/evaluerBench.git
cd evaluerBench
npm install
```

`package.json` pre-approves esbuild's install script (`allowScripts`) for npm versions that block install scripts by default, so no interactive approval is needed.

Configure the endpoints. Settings resolve in the order env var > `config.json` > built-in default (see `src/config.ts`):

```bash
cp config.example.json config.json   # target/evaluator base URLs, outputDir, defaultTemperature
cp .env.example .env                 # API keys
```

| Env var | Purpose | Default |
|---|---|---|
| `TARGET_BASE_URL` | Model under test | `http://localhost:11434/v1` |
| `TARGET_API_KEY` | Only if the target server needs auth | `not-needed-for-local` |
| `EVALUATOR_BASE_URL` | LLM judge endpoint | `https://api.openai.com/v1` |
| `EVALUATOR_API_KEY` | LLM judge key | none |
| `EVALUATOR_MODEL` | LLM judge model | `gpt-4o-mini` |

Run it:

```bash
npm run evaluerBench -- <modelName> [options]

npm run evaluerBench -- qwen3:8b                                 # every eval, sequentially
npm run evaluerBench -- qwen3:8b -e logic-race-order             # one eval by id
npm run evaluerBench -- qwen3:8b -p                              # parallel map-reduce
npm run evaluerBench -- qwen3:8b -c ./config.lab.json -o ./out   # custom config and output dir
```

| Flag | Meaning |
|---|---|
| `-p, --parallel` | Fan out generation and judging with LangGraph `Send` (map-reduce) |
| `-c, --config <path>` | Config file (default `./config.json`) |
| `-e, --eval <id>` | Run a single eval by its `id` |
| `-o, --output <dir>` | Results directory (overrides `outputDir` in config) |

The process exits non-zero if any eval file was skipped, a generation request errored, or nothing ran, so callers can detect failures. Timeouts are not process errors; they are recorded in the run JSON as `error: "TIMEOUT"`.

## Writing an eval

One YAML file per test case in `evals/`. This is `evals/08-logic-race-order.eval`:

```yaml
id: "logic-race-order"
name: "Sequential Race Logic"
category: "logic"
tags: ["reasoning", "puzzle", "strict-formatting"]
temperature_override: 0.0
display_type: "code"
prompt: |
  Alice finished a race before Bob, but behind Charlie. Dave finished after Bob. Eve finished exactly in the middle of the pack.

  Determine the exact finishing order of all five runners.
  Output ONLY a comma-separated list of the names from first place to last place. Do not include any other text or punctuation.
is_graded: true
grading_type: "exact-match"
reference_answer: "Charlie, Alice, Eve, Bob, Dave"
```

Schema (`src/evalSchema.ts`): `id` and `prompt` are required. `grading_type` is one of `exact-match`, `regex`, `llm-judge` (default) or `none`; `exact-match` and `regex` require `reference_answer`, and regexes must compile. `none` is for ungraded showcase evals and requires `is_graded: false`. Optional: `name`, `category`, `tags`, `temperature_override`, `judge_prompt`, `pass_threshold` (0-100, default 70, LLM judge only), `display_type` (`text`, `code`, `html-iframe`), `timeout_ms` (default 360000). Unknown keys are rejected so typos fail loudly.

## Output

Results are organized by model, then eval, then individual run:

```
<outputDir>/
  <model>/
    <evalId>/
      <timestamp>.json               # one file per run
      artifact-<timestamp>.html      # html-iframe evals only; named in that run's JSON as artifactFilename
```

Each run JSON contains the prompt, raw output, `metrics` (`timeToFirstTokenMs`, `tokensPerSecond`, `totalLatencyMs`, `inputTokens`, `outputTokens`, `tokensEstimated`, `timestamp`), `judge` (`score`, `passed`, `reasoning`, and for LLM-judged evals `passThreshold`; `judgeError: true` when the judge itself failed), `error` (`"TIMEOUT"` on timeout), `executionMode`, and an optional LangSmith `traceUrl`. Runs accumulate rather than overwrite, so history per model and eval is kept. [oney.dev/evals](https://oney.dev/evals) reads these files directly.

The console summary reports pass rate two ways: over evals that received a verdict, and over every graded eval attempted (timeouts and generation errors count as failures). Judge-model failures are excluded from both and counted separately.

## Python entry point

`main.py` exposes `run_evaluation_suite(model, output_dir)`, which installs dependencies if needed and runs the CLI with `--output output_dir`, raising `CalledProcessError` on a non-zero exit. [Crucible](https://github.com/joshoney/Crucible) calls it from a Python Temporal worker to orchestrate benchmark runs.

```python
from main import run_evaluation_suite
run_evaluation_suite("qwen3:8b", "/data/evaluer-results")
```

## Design decisions and limitations

- **Per-eval runs, not per-suite runs.** Long multi-eval runs timed out on small hardware, so the output is keyed by model and eval rather than by a single run folder. Evals can be run one at a time (`-e`) and retried independently, and results from different sessions merge naturally.
- **Sequential by default.** The sequential loop keeps one request in flight to protect local VRAM. `--parallel` uses LangGraph's `Send` API for map-reduce fan-out when the server can batch.
- **Cheap graders first.** `exact-match` and `regex` are deterministic and free; the LLM judge is only used for open-ended answers.
- **Cloud LLM judge by default** (`gpt-4o-mini`). A judge stronger than the local model under test keeps grading quality independent of the hardware. It can point at any OpenAI-compatible endpoint.
- **LLM-judge caveats.** Scores are only as good as the rubric and the judge, and are not calibrated across judge models. Model output is wrapped in unique delimiters and the judge is told to treat it as data, which reduces but does not eliminate prompt injection. `passed` is derived as `score >= pass_threshold` so it cannot disagree with the score. A judge failure is recorded as `judgeError`, not as a model failure.
- **Single sample per run.** There are no repeats yet, so a single result does not show run-to-run variance; treat small pass-rate differences between models as noise.
- **Token counts may be estimated.** If the server reports no usage, tokens are estimated as characters / 4 and `metrics.tokensEstimated` is `true`; tokens/sec is then approximate.

## Development

```bash
npx tsc --noEmit   # typecheck
npm run lint       # oxlint
npm test           # Jest: unit tests per node, router tests, end-to-end graph tests with fake models
```

CI (`.github/workflows/ci.yml`) runs all three on every push and pull request. The end-to-end tests compile the real graph and run it in both sequential and parallel modes against fake models and a fake evals directory, then check the files written to disk. A test also validates every eval in `evals/` against the schema.

Linting uses the `anti-slop` Oxlint plugin from [dmmulroy/anti-slop](https://github.com/dmmulroy/anti-slop), vendored in `tools/oxlint/anti-slop/`.

## Roadmap

- **Repeats and variance:** run each eval N times and report mean, spread and pass@k.
- **Filtered execution:** `--tags` / `--category` to run subsets.
- **Regression diffs:** compare two models or quantizations eval by eval (TPS and score deltas).
- **Multi-turn evals:** conversational arrays instead of a single prompt, to test long-context degradation.
- **Judge calibration:** score a fixed set of known-good and known-bad answers to track judge agreement.

## License

ISC, see [LICENSE](LICENSE).
