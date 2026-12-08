"""Grades test_stack.py: it must pass on the real stack and fail on every broken one."""
import os
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
TESTS = os.path.join(HERE, "test_stack.py")
if not os.path.exists(TESTS):
    sys.exit("test_stack.py is missing")


def run_with(stack_source):
    with tempfile.TemporaryDirectory() as tmp:
        shutil.copy(TESTS, os.path.join(tmp, "test_stack.py"))
        shutil.copy(stack_source, os.path.join(tmp, "stack.py"))
        return subprocess.run(
            [sys.executable, "-B", "-m", "unittest", "-q", "test_stack"],
            cwd=tmp, capture_output=True, text=True, timeout=60,
        )


real = run_with(os.path.join(HERE, "stack.py"))
if real.returncode != 0:
    sys.exit("the tests fail on the correct stack:\n" + real.stderr[-1500:])

mutants_dir = os.path.join(HERE, "mutants")
survivors = [
    name for name in sorted(os.listdir(mutants_dir))
    if run_with(os.path.join(mutants_dir, name)).returncode == 0
]
if survivors:
    sys.exit("the tests pass on broken stacks: " + ", ".join(survivors))
print("ok")
