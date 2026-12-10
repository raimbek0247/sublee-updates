#!/usr/bin/env python3
"""Checks that every version number in update.json and SubLee-update.zip is the same,
and that size/sha256 in update.json (when present) match the archive.

Run from the repository root: python3 scripts/check-versions.py
"""
import hashlib
import json
import os
import re
import sys
import zipfile

ZIP = "SubLee-update.zip"


def main():
    found = {}
    with open("update.json", encoding="utf-8") as f:
        upd = json.load(f)
    found["update.json"] = upd.get("version")
    zip_name = upd.get("zip") or ZIP
    with zipfile.ZipFile(zip_name) as z:
        def read(name):
            return z.read("SubFlow/" + name).decode("utf-8")

        found["version.json"] = json.loads(read("version.json")).get("version")
        log = json.loads(read("version.json")).get("log") or [{}]
        found["version.json log[0]"] = log[0].get("v")
        csxs = read("CSXS/manifest.xml")
        m = re.search(r'ExtensionBundleVersion="([^"]+)"', csxs)
        found["CSXS/manifest.xml bundle"] = m.group(1) if m else None
        m = re.search(r'<Extension Id="[^"]+" Version="([^"]+)"', csxs)
        found["CSXS/manifest.xml extension"] = m.group(1) if m else None
        m = re.search(r"<Version>([^<]+)</Version>", read("resolve/manifest.xml"))
        found["resolve/manifest.xml"] = m.group(1) if m else None
        found["resolve/package.json"] = json.loads(read("resolve/package.json")).get("version")

    bad = False
    if "sha256" in upd or "size" in upd:
        size = os.path.getsize(zip_name)
        with open(zip_name, "rb") as f:
            digest = hashlib.sha256(f.read()).hexdigest()
        print(f"{'update.json size':32} {upd.get('size')} (archive: {size})")
        print(f"{'update.json sha256':32} {upd.get('sha256')}")
        if upd.get("size") != size or upd.get("sha256") != digest:
            print(f"\nsize/sha256 in update.json do not match {zip_name} (actual sha256 {digest}). Update them.")
            bad = True

    for k, v in found.items():
        print(f"{k:32} {v}")
    if len(set(found.values())) != 1:
        print("\nVersion numbers differ. Set the same number everywhere before publishing.")
        return 1
    if bad:
        return 1
    print("\nOK: all versions match.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
