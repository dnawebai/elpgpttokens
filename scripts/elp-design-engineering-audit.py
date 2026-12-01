#!/usr/bin/env python3
"""Local-only, bounded source audit for the joint design/engineering workflow."""
from __future__ import annotations
import argparse
import hashlib
import json
import re
from pathlib import Path
from collections import Counter

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / ".elp/design-engineering"

def read_safe(path):
    resolved = (ROOT / path).resolve()
    if ROOT not in resolved.parents or not resolved.is_file():
        raise ValueError("Missing or out-of-scope file: " + str(path))
    if resolved.stat().st_size > 2_000_000:
        raise ValueError("Source exceeds audit size limit: " + str(path))
    return resolved.read_bytes()

def git_blob(data):
    return hashlib.sha1(b"blob " + str(len(data)).encode() + bytes([0]) + data).hexdigest()

def verify():
    m = json.loads(read_safe(".elp/design-engineering/UPSTREAM.json"))
    if len(m["files"]) != 12 or len({f["path"] for f in m["files"]}) != 12:
        raise ValueError("Unexpected manifest file set")
    for f in m["files"]:
        if not f["path"].startswith(".elp/design-engineering/reference/"):
            raise ValueError("Out-of-scope reference")
        if git_blob(read_safe(f["path"])) != f["git_blob_sha"]:
            raise ValueError("Reference digest mismatch: " + f["path"])
    a=read_safe(".agents/skills/elp-design-engineering/SKILL.md")
    b=read_safe(".claude/skills/elp-design-engineering/SKILL.md")
    if a != b:
        raise ValueError("Agent entrypoints diverged")
    if b"elp-design-engineering" not in read_safe("AGENTS.md"):
        raise ValueError("Project instructions do not reference the skill")
    return len(m["files"])

def audit():
    profile=json.loads(read_safe(".elp/design-engineering/project.json"))
    files=[]
    colors=Counter()
    vars=set()
    font_count=0
    focus=0
    motion=0
    for p in profile["source_paths"]:
        raw=read_safe(p)
        files.append({"path":p,"git_blob_sha":git_blob(raw),"bytes":len(raw)})
        if p.endswith((".css",".scss",".ts",".tsx")):
            code=re.sub(r"/\*[\s\S]*?\*/","",raw.decode("utf-8"))
            colors.update(v.lower() for v in re.findall(r"#[0-9a-fA-F]{3,8}\b",code))
            vars.update(re.findall(r"(?<![\w-])(--[\w-]+)\s*:",code))
            font_count+=len(re.findall(r"font-family\s*:",code,re.I))
            focus+=len(re.findall(r":focus-visible\b",code))
            motion+=len(re.findall(r"prefers-reduced-motion",code))
    pkg={}
    if (ROOT/"package.json").is_file():
        pkg=json.loads(read_safe("package.json"))
    scripts=pkg.get("scripts",{})
    design_doc=(ROOT/"DESIGN.md").is_file()
    return {
        "schema_version":1,
        "project":profile["project"],
        "scope":"Selected source files only; no rendered-screen, security or runtime certification",
        "source_files":files,
        "design_doc_present":design_doc,
        "distinct_color_literals":len(colors),
        "top_observed_color_literals":dict(colors.most_common(12)),
        "css_custom_property_declarations":len(vars),
        "font_family_declarations":font_count,
        "focus_visible_occurrences":focus,
        "reduced_motion_occurrences":motion,
        "declared_quality_scripts":sorted(k for k in scripts if k in ("build","lint","typecheck","test","check","verify:local") or k.startswith(("test:","verify:"))),
        "next_actions":([
            "Extract or document a project-owned design system from actual source; do not copy another product's brand."
        ] if not design_doc else ["Compare sampled styles with the existing approved DESIGN.md without overwriting it."])+[
            "Review literal colors by semantic role, not by count; preserve intentional branding and status exceptions.",
            "Render and test actual menus, keyboard focus, contrast, layouts, responsive states and reduced motion.",
            "Use existing project verification and independently reviewed signed PR gates; no production mutation by this audit."
        ]
    }

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--verify",action="store_true")
    args=parser.parse_args()
    checked=verify()
    result=audit()
    result["pinned_reference_files_verified"]=checked
    result["static_verification_passed"]=True
    if args.verify:
        print(json.dumps({"project":result["project"],"pinned_reference_files_verified":checked,"source_files_read":len(result["source_files"]),"static_verification_passed":True}))
    else:
        print(json.dumps(result,indent=2))
if __name__=="__main__":
    main()
