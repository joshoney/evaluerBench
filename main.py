import os
import subprocess
import shutil
import glob

def run_evaluation_suite(model: str, output_dir: str):
    """
    Python wrapper for the legacy TypeScript evaluerBench.
    Executes the TS benchmark and copies the resulting artifacts to the Temporal output_dir.
    """
    # Directory of this script is the evaluerBench root
    evaluer_dir = os.path.dirname(os.path.abspath(__file__))
    
    # Check if node_modules exists, run npm install if not
    if not os.path.exists(os.path.join(evaluer_dir, "node_modules")):
        print("Installing evaluerBench dependencies...")
        subprocess.run(["npm", "install"], cwd=evaluer_dir, check=True)
    
    # Run the benchmark
    print(f"Running evaluerBench for model {model}...")
    subprocess.run(
        ["npm", "run", "evaluerBench", "--", model],
        cwd=evaluer_dir,
        check=True,
        # Ensure we can find 'npm' if it's in a standard path
        env=os.environ.copy()
    )
    
    # Find the newest run folder in results
    results_dir = os.path.join(evaluer_dir, "results")
    run_folders = glob.glob(os.path.join(results_dir, "run-*"))
    if not run_folders:
        raise FileNotFoundError("No run folders found in evaluerBench/results.")
    
    newest_run = max(run_folders, key=os.path.getmtime)
    print(f"Copying results from {newest_run} to {output_dir}...")
    
    # Copy all files from the newest run folder to the requested output_dir
    os.makedirs(output_dir, exist_ok=True)
    for filename in os.listdir(newest_run):
        source_path = os.path.join(newest_run, filename)
        dest_path = os.path.join(output_dir, filename)
        if os.path.isfile(source_path):
            shutil.copy2(source_path, dest_path)
