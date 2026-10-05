import os
import shutil
import subprocess


def run_evaluation_suite(model: str, output_dir: str):
    """
    Python entry point for evaluerBench, used by Crucible's Temporal worker.
    Runs the TypeScript benchmark and writes results directly into output_dir as
    <model>/<evalId>/<timestamp>.json, plus <model>/<evalId>/artifact-<timestamp>.html
    for html-iframe evals.
    Raises CalledProcessError if the benchmark fails.
    """
    # Directory of this script is the evaluerBench root
    evaluer_dir = os.path.dirname(os.path.abspath(__file__))

    # Resolve npm explicitly so this also works on Windows (npm.cmd)
    npm = shutil.which("npm")
    if npm is None:
        raise FileNotFoundError("npm was not found on PATH.")

    # Check if node_modules exists, run npm install if not
    if not os.path.exists(os.path.join(evaluer_dir, "node_modules")):
        print("Installing evaluerBench dependencies...")
        subprocess.run([npm, "install"], cwd=evaluer_dir, check=True)

    os.makedirs(output_dir, exist_ok=True)

    print(f"Running evaluerBench for model {model}, writing results to {output_dir}...")
    subprocess.run(
        [npm, "run", "evaluerBench", "--", model, "--output", os.path.abspath(output_dir)],
        cwd=evaluer_dir,
        check=True,
        env=os.environ.copy(),
    )
