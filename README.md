# evaluerBench 🧪

An automated, local-first LLM evaluation and benchmarking pipeline powered by **LangGraph** and **LangChain**. 

`evaluerBench` is a benchmarking tool using a state machine architecture to orchestrate multi-step evaluations, handle hardware-constrained cyclic execution, and route test cases through intelligent grading pathways. It exports structured JSON and raw HTML artifacts, designed to be consumed by component-driven static sites for developer portfolios and performance dashboards.

## 🚀 Quick Start

### 1. Installation
Clone the repository and install dependencies. (Note: The execution engine `tsx` utilizes `esbuild`, which may require explicit permission on secure npm setups).

```bash
git clone https://github.com/yourusername/evaluer-bench.git
cd evaluer-bench
npm install
npm install-scripts approve esbuild
```

### 2. Configuration
The architecture strictly separates sensitive API keys from static runtime settings.

1. **Secrets:** Copy `.env.example` to `.env` and add your evaluator API key (if needed).
2. **Settings:** Copy `config.example.json` to `config.json`. Configure your local target server (e.g., Lemonade, Ollama, vLLM) and default parameters here.

### 3. Run a Benchmark
Execute the pipeline against your target model. The tool will parse all `.eval` files in the `/evals` directory.

```bash
npm run evaluerBench Qwen3.5-35B-A3B-GGUF
```
*Tip: Add `--parallel` to run Map-Reduce concurrent generation if your hardware supports high-throughput batching.*

---

## 🧠 Under the Hood: The Architecture

`evaluerBench` is built on a **LangGraph StateGraph**, which allows for complex routing, cyclic execution loops, and centralized state management.

1. **`loadEvals` Node:** Ingests YAML test definitions, extracting prompts, configuration overrides, and display preferences.
2. **Dynamic Router:** Determines whether to run sequentially (protecting low-throughput local hardware from OOM crashes) or fan-out via LangGraph's `Send` API for parallel Map-Reduce execution.
3. **`generate` Node:** Streams responses from the local target model via LangChain's OpenAI-compatible driver. It calculates **Time to First Token (TTFT)** and active **Tokens Per Second (TPS)** independently of total latency.
4. **`judge` Node (Fast-Path Routing):**
   * **Zero-Cost Path:** If an eval requires `exact-match` or `regex` validation, the node grades it instantly using zero tokens.
   * **LLM-as-a-Judge Path:** Evaluates open-ended reasoning or coding tasks using a secondary model enforcing strict structured JSON output via Zod.
5. **`export` Node:** Aggregates the graph state and writes a cleanly structured `bench.json` into a timestamped run folder, extracting any visual demos (`display_type: "html-iframe"`) into standalone `.html` artifacts.

### Integration & Entry Points

*   **Standalone Use:** The core benchmark tool is written in TypeScript and can be run independently via `npm run evaluerBench`.
*   **Temporal Integration:** Because the Temporal workers in Project X are Python-based, we provide `main.py` as a lightweight adapter. It programmatically executes the TypeScript CLI and manages the output artifacts for the Temporal workflow.

---

## 🔭 The Roadmap

Potential features for `evaluerBench`:

* **Filtered Execution (`--tags` / `--category`):** Add CLI flags to run specific subsets of tests (e.g., `npm run evaluerBench --tags coding,logic`) rather than the entire `/evals` directory.
* **Determinism & Consistency Testing:** Allow multi-call requests for a single eval to measure how consistently a model solves a problem across varying temperatures or multiple attempts (Pass@1 vs Pass@5).
* **Automated Regression Comparisons:** A utility command to diff two `bench.json` files, instantly highlighting TPS degradations or logic regressions between different model quantizations (e.g., Q4 vs Q8).
* **Multi-Turn Context Benchmarking:** Expand the .eval YAML schema to support sequential conversational arrays rather than a single zero-shot prompt. This will stress-test a quantized model's memory degradation and reasoning stability deep into a multi-turn chat window.
* **Tournament Mode (--versus <modelName>):** Introduce competitive A/B testing where the graph fans out identical evaluation suites to two distinct models. The LLM-as-a-judge node then acts as an impartial referee, scoring outputs side-by-side to definitively declare a winner based on accuracy, formatting, and hardware efficiency.
