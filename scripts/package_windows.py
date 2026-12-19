"""Build the Windows installer in a normal (Medium integrity) directory outside the
workspace, then copy the artifacts back for delivery.

The project workspace inherits a Low integrity label on this machine. Building
inside it makes electron-builder's intermediate uninstaller setup run with a Low
token; that setup creates the default install directory during .onInit and then
blocks on an invisible access error. Building in %TEMP% (normal label) keeps the
whole packaging chain at the integrity level a real user has. The delivered EXE is
then shipped inside a ZIP (scripts/archive_windows.py) so extraction restores a
normal label on the user's machine.
"""
from pathlib import Path
import json
import os
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
CONFIG = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
OUTPUT = Path(tempfile.mkdtemp(prefix="dayglance-" + CONFIG["version"] + "-build-")) / "windows"
CLI = ROOT / "node_modules" / "electron-builder" / "cli.js"

# Windows PowerShell 5.1 decodes BOM-less scripts as ANSI; the progress helper
# contains Chinese UI text, so the embedded copy is UTF-8 with BOM.
PREPARED = ROOT / "build" / "installer"
PREPARED.mkdir(parents=True, exist_ok=True)
helper = (ROOT / "scripts" / "installer-progress.ps1").read_text(encoding="utf-8")
(PREPARED / "dg-progress.ps1").write_text("\ufeff" + helper, encoding="utf-8")

OUTPUT.mkdir(parents=True, exist_ok=True)

command = [sys.executable, str(CLI), "--win", "nsis", "--x64",
           "--config.directories.output=" + str(OUTPUT)]
# Use the local Node runtime, not the Python executable, when spawning the CLI.
command[0] = shutil.which("node") or "node"
print("electron-builder output:", OUTPUT, flush=True)
result = subprocess.run(command, cwd=ROOT)
if result.returncode != 0:
    raise SystemExit("electron-builder failed with exit code " + str(result.returncode))

destination = ROOT / CONFIG["build"]["directories"]["output"]
destination.mkdir(parents=True, exist_ok=True)
copied = []
for artifact in sorted(OUTPUT.iterdir()):
    if artifact.suffix.lower() in (".exe", ".blockmap"):
        shutil.copyfile(artifact, destination / artifact.name)
        copied.append(artifact.name)
if not copied:
    raise SystemExit("electron-builder produced no installer artifacts in " + str(OUTPUT))
print("artifacts copied to " + str(destination) + ": " + ", ".join(copied), flush=True)
