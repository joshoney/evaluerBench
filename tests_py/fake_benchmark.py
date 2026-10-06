"""Stand-in for the evaluerBench CLI in the main.py tests.

Prints `total` progress lines with `delay` seconds between them, then either exits with
`exit_code` or, with --hang, waits to be stopped. On SIGTERM it writes `--marker` (to show
the graceful path ran) and exits 143, unless --ignore-sigterm is given.
"""

import argparse
import signal
import sys
import time

parser = argparse.ArgumentParser()
parser.add_argument("--total", type=int, default=3)
parser.add_argument("--delay", type=float, default=0.2)
parser.add_argument("--exit-code", type=int, default=0)
parser.add_argument("--hang", action="store_true")
parser.add_argument("--ignore-sigterm", action="store_true")
parser.add_argument("--marker")
args = parser.parse_args()


def on_sigterm(_signum, _frame):
    if args.marker:
        with open(args.marker, "w") as f:
            f.write("saved")
    sys.exit(143)


signal.signal(signal.SIGTERM, signal.SIG_IGN if args.ignore_sigterm else on_sigterm)

print("Starting fake benchmark", flush=True)
for completed in range(1, args.total + 1):
    time.sleep(args.delay)
    print("streamed text", flush=True)
    print(f'EVALUERBENCH_PROGRESS {{"completed":{completed},"total":{args.total}}}', flush=True)

while args.hang:
    time.sleep(0.05)

sys.exit(args.exit_code)
