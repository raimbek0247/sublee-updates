#!/usr/bin/env python3
"""Puts the built-in Premiere templates into SubLee-update.zip (as SubFlow/mogrt/).

1. In After Effects 2026: SubLee panel -> Styles -> Advanced -> "Build built-in templates for Premiere".
   The templates land in ~/.subflow/mogrt-builtin together with params.json.
2. From the repository root:  python3 scripts/add-builtin-mogrts.py ~/.subflow/mogrt-builtin
   Old SubFlow/mogrt/ entries in the zip are replaced. Nothing else in the zip changes.
"""
import json
import os
import sys
import zipfile

ZIP = "SubLee-update.zip"
PREFIX = "SubFlow/mogrt/"


def main():
    if len(sys.argv) != 2:
        print(__doc__)
        return 2
    src = os.path.expanduser(sys.argv[1])
    with open(os.path.join(src, "params.json"), encoding="utf-8") as f:
        params = json.load(f)
    files = sorted({name for sides in params.get("anims", {}).values() for name in sides.values()})
    if "none" not in params.get("anims", {}):
        print("params.json has no 'none' template (the fallback). Build the templates again.")
        return 1
    for name in files:
        path = os.path.join(src, name)
        with open(path, "rb") as f:
            if f.read(2) != b"PK":
                print(f"{name} is not a valid .mogrt")
                return 1
    tmp = ZIP + ".tmp"
    with zipfile.ZipFile(ZIP) as zi, zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as zo:
        for info in zi.infolist():
            if info.filename.startswith(PREFIX):
                continue
            zo.writestr(info, zi.read(info.filename))
        zo.writestr(zipfile.ZipInfo(PREFIX), b"")
        zo.write(os.path.join(src, "params.json"), PREFIX + "params.json")
        for name in files:
            zo.write(os.path.join(src, name), PREFIX + name)
    os.replace(tmp, ZIP)
    print(f"Added {len(files)} templates + params.json to {ZIP}. Run scripts/check-versions.py next.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
