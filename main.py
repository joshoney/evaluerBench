"""
Python entry point for evaluerBench, used by Crucible's Temporal worker.

run_evaluation_suite(model, output_dir) runs the TypeScript benchmark and writes results
directly into output_dir as <model>/<evalId>/<timestamp>.json, plus
<model>/<evalId>/artifact-<timestamp>.html for html-iframe evals.

The benchmark runs as a child process that is polled every poll_interval seconds, so the
caller can heartbeat (on_tick) and cancel (should_cancel) while it runs. The child's
stdout is forwarded to this process's stdout and parsed for progress lines of the form
EVALUERBENCH_PROGRESS {"completed":3,"total":49}.
"""

import json
import os
import shutil
import subprocess
import sys
import threading
from typing import Callable, List, Optional

PROGRESS_PREFIX = "EVALUERBENCH_PROGRESS"


class EvaluationCancelled(Exception):
    """Raised when should_cancel() returned True and the benchmark process was stopped."""


def run_evaluation_suite(
    model: str,
    output_dir: str,
    on_tick: Optional[Callable[[dict], None]] = None,
    should_cancel: Optional[Callable[[], bool]] = None,
    poll_interval: float = 5.0,
    grace_period: float = 30.0,
) -> None:
    """
    Run every eval against `model` and write the results into `output_dir`.

    on_tick(progress) is called once per poll_interval with the latest progress, e.g.
    {"completed": 3, "total": 49} ({"completed": 0, "total": None} before the first eval
    finishes), whether or not progress changed, so it can serve as a liveness heartbeat.
    After a run that was not cancelled it is called once more with the final progress.

    should_cancel() is checked once per poll_interval. When it returns True the benchmark
    gets SIGTERM, saves the results generated so far (marked "cancelled": true) and exits
    143; it is killed if still running after grace_period seconds. EvaluationCancelled is
    then raised. On Windows terminate() is TerminateProcess, so nothing more is saved there.

    Raises subprocess.CalledProcessError if the benchmark exits non-zero, and
    FileNotFoundError if npm or node is not on PATH. If on_tick or should_cancel raises,
    the benchmark is stopped the same way and the exception propagates.
    """
    # Directory of this script is the evaluerBench root
    evaluer_dir = os.path.dirname(os.path.abspath(__file__))
    cmd = _benchmark_command(evaluer_dir, model, output_dir)
    print(f"Running evaluerBench for model {model}, writing results to {output_dir}...", flush=True)
    _run_with_progress(cmd, evaluer_dir, on_tick, should_cancel, poll_interval, grace_period)


def _benchmark_command(evaluer_dir: str, model: str, output_dir: str) -> List[str]:
    """Install dependencies if needed and return the command that runs the CLI."""
    # Resolve npm explicitly so this also works on Windows (npm.cmd)
    npm = shutil.which("npm")
    if npm is None:
        raise FileNotFoundError("npm was not found on PATH.")
    node = shutil.which("node")
    if node is None:
        raise FileNotFoundError("node was not found on PATH.")

    # Check if node_modules exists, run npm install if not
    if not os.path.exists(os.path.join(evaluer_dir, "node_modules")):
        print("Installing evaluerBench dependencies...", flush=True)
        subprocess.run([npm, "install"], cwd=evaluer_dir, check=True)

    os.makedirs(output_dir, exist_ok=True)

    # Same as `npm run evaluerBench`, but node is the direct child, so SIGTERM reaches the
    # benchmark instead of stopping at the npm and shell wrappers.
    return [
        node, "--no-warnings", "--import", "tsx", os.path.join("src", "index.ts"),
        model, "--output", os.path.abspath(output_dir),
    ]


def parse_progress_line(line: str) -> Optional[dict]:
    """Return the progress dict from a line of CLI output, or None if it has none.

    The prefix is searched anywhere in the line: in parallel mode a progress line can
    follow another eval's streamed output that has no trailing newline yet.
    """
    index = line.find(PROGRESS_PREFIX)
    if index < 0:
        return None
    try:
        progress, _ = json.JSONDecoder().raw_decode(line[index + len(PROGRESS_PREFIX):].lstrip())
    except ValueError:
        return None
    return progress if isinstance(progress, dict) else None


def _forward(line: str) -> None:
    try:
        sys.stdout.write(line)
    except UnicodeEncodeError:
        # Consoles with a legacy code page cannot print the CLI's emoji
        encoding = sys.stdout.encoding or "ascii"
        sys.stdout.write(line.encode(encoding, errors="replace").decode(encoding))
    sys.stdout.flush()


def _stop(proc: subprocess.Popen, grace_period: float) -> None:
    """SIGTERM (TerminateProcess on Windows), then kill after grace_period seconds."""
    if proc.poll() is not None:
        return
    proc.terminate()
    try:
        proc.wait(timeout=grace_period)
    except subprocess.TimeoutExpired:
        proc.kill()
        proc.wait()


def _run_with_progress(
    cmd: List[str],
    cwd: str,
    on_tick: Optional[Callable[[dict], None]],
    should_cancel: Optional[Callable[[], bool]],
    poll_interval: float,
    grace_period: float,
) -> None:
    progress = {"completed": 0, "total": None}
    lock = threading.Lock()

    proc = subprocess.Popen(
        cmd,
        cwd=cwd,
        env=os.environ.copy(),
        stdout=subprocess.PIPE,
        text=True,
        encoding="utf-8",
        errors="replace",
        bufsize=1,
    )

    # Drain stdout on a thread so a full pipe never blocks the child and the poll loop
    # stays responsive. Works the same on Windows and POSIX.
    def read_stdout() -> None:
        nonlocal progress
        assert proc.stdout is not None
        for line in proc.stdout:
            _forward(line)
            parsed = parse_progress_line(line)
            if parsed is not None:
                with lock:
                    progress = parsed

    reader = threading.Thread(target=read_stdout, name="evaluerbench-stdout", daemon=True)
    reader.start()

    def latest_progress() -> dict:
        with lock:
            return dict(progress)

    cancelled = False
    try:
        while True:
            if on_tick is not None:
                on_tick(latest_progress())
            if should_cancel is not None and should_cancel():
                cancelled = True
                _stop(proc, grace_period)
                break
            try:
                proc.wait(timeout=poll_interval)
                break
            except subprocess.TimeoutExpired:
                continue
    finally:
        # Never leave the benchmark running if a callback raised
        _stop(proc, grace_period)
        reader.join(timeout=5)

    if not cancelled and on_tick is not None:
        on_tick(latest_progress())  # final progress, e.g. {"completed": 49, "total": 49}
    if cancelled:
        raise EvaluationCancelled(
            f"evaluerBench was cancelled (exit code {proc.returncode}); "
            "results saved before the cancellation are kept in the output directory."
        )
    if proc.returncode != 0:
        raise subprocess.CalledProcessError(proc.returncode, cmd)
