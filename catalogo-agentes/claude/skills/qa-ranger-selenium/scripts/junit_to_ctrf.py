#!/usr/bin/env python3
"""Convierte JUnit XML real y archivos de sesión Selenium a CTRF validable."""
import argparse
import json
import re
import shutil
import time
from pathlib import Path
import xml.etree.ElementTree as ET


def safe_directory(root: Path, target: Path):
    relative = target.relative_to(root)
    current = root
    for part in relative.parts:
        current = current / part
        if current.is_symlink():
            raise ValueError(f"Enlace no permitido: {current}")
        if current.exists():
            if not current.is_dir() or not current.resolve().is_relative_to(root):
                raise ValueError(f"Destino fuera del proyecto: {current}")
        else:
            current.mkdir()


def convert(project: Path, run_id: str, stack: str, xml_files: list[Path]):
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", run_id) or run_id.endswith("."):
        raise ValueError("QA_RUN_ID inválido")
    root = project.resolve()
    manifests = {}
    for file in (root / "resources/qa").glob(f"*/*/{run_id}/{stack}/attempt-*/case.json"):
        safe_directory(root, file.parent)
        info = json.loads(file.read_text(encoding="utf-8"))
        if info["caseId"] != file.parents[3].name:
            raise ValueError(f"ID inconsistente: {file}")
        designs = list((root / "resources/qa").glob(f"*/{info['caseId']}/test-case.md"))
        if len(designs) != 1 or designs[0].parent != file.parents[3]:
            raise ValueError(f"El caso {info['caseId']} requiere un único resources/qa/<feature>/{info['caseId']}/test-case.md; encontrados: {len(designs)}")
        safe_directory(root, designs[0].parent)
        if info["caseId"] in manifests:
            raise ValueError(f"Caso duplicado: {info['caseId']}")
        manifests[info["caseId"]] = (info, file.parent)
    tests = []
    seen = set()
    for xml in xml_files:
        for case in ET.parse(xml).getroot().iter("testcase"):
            name = case.get("name", "")
            matches = [(id, info, folder) for id, (info, folder) in manifests.items() if info["name"] == name]
            if len(matches) != 1:
                raise ValueError(f"JUnit XML sin caso único y evidenciado: {name}")
            case_id, info, folder = matches[0]
            if case_id in seen:
                raise ValueError(f"Caso duplicado en JUnit XML: {case_id}")
            seen.add(case_id)
            attachments = []
            for kind, file, content_type in (("screenshot", "screenshot.png", "image/png"),
                                             ("trace", "trace.jsonl", "application/x-ndjson"),
                                             ("video", "video.mp4", "video/mp4")):
                path = folder / file
                if not path.is_file() or path.stat().st_size == 0:
                    raise ValueError(f"Evidencia {kind} ausente o vacía: {path}")
                with path.open("rb") as data:
                    magic = data.read(8)
                if kind == "screenshot" and magic != b"\x89PNG\r\n\x1a\n":
                    raise ValueError(f"Screenshot no es PNG: {path}")
                if kind == "video" and magic[4:8] != b"ftyp":
                    raise ValueError(f"Video no es MP4: {path}")
                if kind == "trace":
                    try:
                        with path.open(encoding="utf-8") as trace:
                            first = json.loads(trace.readline())
                        if "message" not in first:
                            raise ValueError("falta message")
                    except (ValueError, IndexError) as exc:
                        raise ValueError(f"Trace no contiene eventos ChromeDriver: {path}") from exc
                attachments.append({"name": kind, "contentType": content_type,
                                    "path": path.relative_to(root).as_posix()})
            status = "skipped" if case.find("skipped") is not None else "failed" if case.find("failure") is not None or case.find("error") is not None else "passed"
            if status == "skipped":
                raise ValueError(f"Caso omitido sin sesión browser completa: {case_id}")
            duration = round(float(case.get("time", "0")) * 1000)
            tests.append({"name": f"{case_id} [{info['priority']}] {name}", "status": status,
                          "duration": duration, "browser": "chromium", "attachments": attachments,
                          "extra": {"caseId": case_id}})
    if not tests or set(manifests) != seen:
        raise ValueError("JUnit XML vacío o no coincide con los manifiestos de evidencia")
    now = int(time.time() * 1000)
    summary = {"tests": len(tests), "passed": sum(t["status"] == "passed" for t in tests),
               "failed": sum(t["status"] == "failed" for t in tests), "pending": 0,
               "skipped": 0, "other": 0, "start": now, "stop": now}
    report = {"reportFormat": "CTRF", "specVersion": "0.1.0", "generatedBy": "junit_to_ctrf.py",
              "results": {"tool": {"name": stack}, "summary": summary, "tests": tests}}
    outputs = []
    for feature in sorted({folder.parents[3].name for _, folder in manifests.values()}):
        selected = [test for test in tests if manifests[test["extra"]["caseId"]][1].parents[3].name == feature]
        part = json.loads(json.dumps(report))
        part["results"]["tests"] = selected
        part["results"]["summary"].update(tests=len(selected), passed=sum(t["status"] == "passed" for t in selected), failed=sum(t["status"] == "failed" for t in selected))
        output = root / "resources/qa" / feature / "reports" / run_id / "ctrf.json"
        safe_directory(root, output.parent)
        with output.open("x", encoding="utf-8") as stream:
            stream.write(json.dumps(part, ensure_ascii=False, indent=2) + "\n")
        originals = root / "resources/qa" / feature / "test-results" / run_id
        safe_directory(root, originals)
        for xml in xml_files:
            source = xml.resolve()
            if source == originals / source.name:
                continue
            shutil.copy2(source, originals / source.name)
        outputs.append(output)
    return outputs[0] if len(outputs) == 1 else outputs


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--project", type=Path, default=Path("."))
    ap.add_argument("--run-id", required=True)
    ap.add_argument("--stack", choices=("selenium-java", "selenium-python"), required=True)
    ap.add_argument("xml", nargs="+", type=Path)
    args = ap.parse_args()
    print(convert(args.project, args.run_id, args.stack, args.xml))


if __name__ == "__main__":
    main()
