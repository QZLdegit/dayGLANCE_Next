"""Create the safe distribution ZIP for the Windows installer.

Build artifacts created inside the project workspace inherit the workspace volume's
NTFS integrity label (Low on this machine), and a Low-labelled setup.exe installs
itself with a Low token: it then cannot write %LOCALAPPDATA%\\Programs. Shipping the
installer bytes inside a ZIP makes the extraction destination (a normal user folder)
decide the label again, which is the delivery method verified for M1.1/M1.2.

Also writes dist/windows/SHA256SUMS.txt for the delivery record.
"""
from hashlib import sha256
from pathlib import Path
from zipfile import ZipFile, ZIP_STORED
import json

root = Path(__file__).resolve().parents[1]
config = json.loads((root / "package.json").read_text(encoding="utf-8"))
name = config["build"]["artifactName"].replace("${version}", config["version"]).replace("${ext}", "exe")
setup = root / config["build"]["directories"]["output"] / name
archive_path = setup.with_suffix(".zip")
with ZipFile(archive_path, "w", ZIP_STORED) as archive:
    archive.write(setup, setup.name)

lines = []
for path in (setup, archive_path):
    digest = sha256(path.read_bytes()).hexdigest().upper()
    lines.append(f"{digest}  {path.name}")
    print(f"{digest}  {path}")
(root / config["build"]["directories"]["output"] / "SHA256SUMS.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
