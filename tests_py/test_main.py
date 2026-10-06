"""Tests for main.run_evaluation_suite with a fake benchmark command instead of npm/node."""

import os
import subprocess
import sys
import time

import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

import main  # noqa: E402

FAKE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fake_benchmark.py")
POSIX = os.name == "posix"


@pytest.fixture
def fake_command(monkeypatch):
    """Make run_evaluation_suite run fake_benchmark.py with the given arguments."""

    def use(*args):
        cmd = [sys.executable, FAKE, *args]
        monkeypatch.setattr(main, "_benchmark_command", lambda _dir, _model, _out: cmd)
        return cmd

    return use


@pytest.fixture
def popen_calls(monkeypatch):
    """Record terminate() and kill() calls on the benchmark process."""
    calls = []

    class RecordingPopen(subprocess.Popen):
        def terminate(self):
            calls.append("terminate")
            super().terminate()

        def kill(self):
            calls.append("kill")
            super().kill()

    monkeypatch.setattr(main.subprocess, "Popen", RecordingPopen)
    return calls


def test_success_with_only_model_and_output_dir(fake_command, tmp_path, capsys):
    fake_command("--total", "2", "--delay", "0")
    assert main.run_evaluation_suite("model", str(tmp_path)) is None
    out = capsys.readouterr().out
    assert "Starting fake benchmark" in out  # child stdout is forwarded
    assert 'EVALUERBENCH_PROGRESS {"completed":2,"total":2}' in out


def test_non_zero_exit_raises_called_process_error(fake_command, tmp_path):
    cmd = fake_command("--total", "1", "--delay", "0", "--exit-code", "3")
    with pytest.raises(subprocess.CalledProcessError) as info:
        main.run_evaluation_suite("model", str(tmp_path), poll_interval=0.05)
    assert info.value.returncode == 3
    assert info.value.cmd == cmd


def test_on_tick_receives_parsed_progress_every_poll(fake_command, tmp_path):
    fake_command("--total", "3", "--delay", "0.3")
    ticks = []
    main.run_evaluation_suite("model", str(tmp_path), on_tick=ticks.append, poll_interval=0.05)

    assert ticks[0] == {"completed": 0, "total": None}
    assert {"completed": 1, "total": 3} in ticks
    assert {"completed": 2, "total": 3} in ticks
    assert ticks[-1] == {"completed": 3, "total": 3}
    # A heartbeat per poll even when nothing changed: ~0.9s of run at 0.05s polls
    assert len(ticks) >= 8
    completed = [t["completed"] for t in ticks]
    assert completed == sorted(completed)


def test_cancel_terminates_and_raises_evaluation_cancelled(fake_command, popen_calls, tmp_path):
    marker = tmp_path / "saved.txt"
    fake_command("--total", "1", "--delay", "0.1", "--hang", "--marker", str(marker))
    ticks = []

    with pytest.raises(main.EvaluationCancelled):
        main.run_evaluation_suite(
            "model", str(tmp_path),
            on_tick=ticks.append,
            should_cancel=lambda: bool(ticks) and ticks[-1]["completed"] >= 1,
            poll_interval=0.05,
            grace_period=10,
        )

    assert popen_calls == ["terminate"]
    if POSIX:
        # The child's SIGTERM handler ran (on Windows terminate() is TerminateProcess)
        assert marker.read_text() == "saved"


def test_kill_after_grace_period_when_sigterm_is_ignored(fake_command, popen_calls, tmp_path):
    fake_command("--total", "0", "--hang", "--ignore-sigterm")
    started = time.monotonic()

    with pytest.raises(main.EvaluationCancelled):
        main.run_evaluation_suite(
            "model", str(tmp_path),
            should_cancel=lambda: time.monotonic() - started > 0.5,
            poll_interval=0.05,
            grace_period=0.5,
        )

    if POSIX:
        assert popen_calls == ["terminate", "kill"]
        assert time.monotonic() - started >= 1.0  # waited out the grace period first
    else:
        assert popen_calls[0] == "terminate"  # TerminateProcess cannot be ignored


def test_callback_error_stops_the_benchmark(fake_command, popen_calls, tmp_path):
    fake_command("--total", "0", "--hang")

    def failing_tick(_progress):
        raise RuntimeError("heartbeat failed")

    with pytest.raises(RuntimeError, match="heartbeat failed"):
        main.run_evaluation_suite("model", str(tmp_path), on_tick=failing_tick, poll_interval=0.05, grace_period=5)
    assert popen_calls == ["terminate"]


def test_parse_progress_line():
    assert main.parse_progress_line('EVALUERBENCH_PROGRESS {"completed":3,"total":49}\n') == {"completed": 3, "total": 49}
    # In parallel mode the line can follow another eval's unterminated streamed output
    assert main.parse_progress_line('partial tokens EVALUERBENCH_PROGRESS {"completed":1,"total":2}') == {"completed": 1, "total": 2}
    assert main.parse_progress_line("ordinary output") is None
    assert main.parse_progress_line("EVALUERBENCH_PROGRESS not-json") is None
