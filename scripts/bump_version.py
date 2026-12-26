import json
import re
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXT_DIR = ROOT / "extension"
DIST_DIR = ROOT / "dist"


def bump_version(new_version: str) -> None:
    if not re.match(r"^\d+\.\d+\.\d+$", new_version):
        raise ValueError("Version must follow X.Y.Z format (example: 26.0.2)")

    manifest_path = EXT_DIR / "manifest.json"
    manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    manifest["version"] = new_version
    manifest_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")

    config_path = EXT_DIR / "config.js"
    config_text = config_path.read_text(encoding="utf-8")
    updated_config = re.sub(
        r'VERSION:\s*"[^"]+"',
        f'VERSION: "{new_version}"',
        config_text,
        count=1,
    )
    config_path.write_text(updated_config, encoding="utf-8")

    DIST_DIR.mkdir(exist_ok=True)
    zip_path = DIST_DIR / f"appointment-badshah-v{new_version}.zip"
    with zipfile.ZipFile(zip_path, "w", zipfile.ZIP_DEFLATED) as zf:
        for file_path in EXT_DIR.rglob("*"):
            if file_path.is_file():
                zf.write(file_path, file_path.relative_to(EXT_DIR))

    print(f"Updated Appointment Badshah to v{new_version}")
    print(f"Release ZIP created: {zip_path}")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print("Usage: python scripts/bump_version.py 26.0.2")
        sys.exit(1)
    bump_version(sys.argv[1])
