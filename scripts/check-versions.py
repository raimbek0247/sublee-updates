#!/usr/bin/env python3
"""Checks that every version number in update.json and SubLee-update.zip is the same,
and that from 2.4.0 the built-in Premiere templates are in the zip.

Run from the repository root: python3 scripts/check-versions.py
"""
import json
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

        # from 2.4.0 the Premiere panel needs the built-in templates (SubFlow/mogrt) in the package
        names = set(z.namelist())
        ver = tuple(int(x) for x in re.findall(r"\d+", str(found["update.json"]))[:3])
        mogrt_ok = True
        if ver >= (2, 4, 0):
            if "SubFlow/mogrt/params.json" not in names:
                mogrt_ok = False
            else:
                params = json.loads(z.read("SubFlow/mogrt/params.json").decode("utf-8"))
                need = {n for sides in params.get("anims", {}).values() for n in sides.values()}
                missing = sorted(n for n in need if "SubFlow/mogrt/" + n not in names)
                if missing or "none" not in params.get("anims", {}):
                    mogrt_ok = False

    for k, v in found.items():
        print(f"{k:32} {v}")
    if len(set(found.values())) != 1:
        print("\nVersion numbers differ. Set the same number everywhere before publishing.")
        return 1
    if not mogrt_ok:
        print("\nSubFlow/mogrt (built-in Premiere templates) is missing or incomplete. Run scripts/add-builtin-mogrts.py.")
        return 1
    print("\nOK: all versions match.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
