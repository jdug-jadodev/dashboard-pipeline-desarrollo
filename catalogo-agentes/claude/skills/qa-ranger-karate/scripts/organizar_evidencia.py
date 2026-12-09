#!/usr/bin/env python3
"""Copia cada resultado Cucumber de Karate a la carpeta de su caso real."""
import argparse
import json
import re
import shutil
import time
from pathlib import Path

CASE = re.compile(r"^(TC|SEC|FRAUD|API|A11Y|PERF)-[0-9]+(?=\s|$)")
RUN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._-]*$")


def safe_directory(root: Path, target: Path):
    root = root.resolve(strict=True)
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


def organize(project: Path, run_id: str):
    project = project.resolve(strict=True)
    if not RUN.fullmatch(run_id) or run_id.endswith("."):
        raise ValueError("runId inválido")
    reports = project / "target" / "karate-reports" / run_id
    files = sorted(reports.rglob("*.json"))
    seen = set()
    feature_dirs = set()
    cases_by_feature = {}
    count = 0
    for source in files:
        try:
            data = json.loads(source.read_text(encoding="utf-8"))
        except (UnicodeError, ValueError):
            continue
        features = data if isinstance(data, list) else [data]
        for feature in features:
            if not isinstance(feature, dict) or not isinstance(feature.get("elements"), list):
                continue
            for scenario in feature["elements"]:
                if scenario.get("type") == "background":
                    continue
                match = CASE.match(scenario.get("name", ""))
                if not match:
                    raise ValueError(f"Escenario sin ID simple: {scenario.get('name')}")
                case_id = match.group(0).strip()
                designs = list((project / "resources" / "qa").glob(f"*/{case_id}/test-case.md"))
                if len(designs) != 1:
                    raise ValueError(f"{case_id}: se requiere un único resources/qa/<feature>/{case_id}/test-case.md; encontrados: {len(designs)}")
                design = designs[0]
                safe_directory(project, design.parent)
                feature_dirs.add(design.parents[1])
                if case_id in seen:
                    raise ValueError(f"ID de caso duplicado en la corrida: {case_id}")
                seen.add(case_id)
                target = design.parent / run_id / "karate" / "attempt-0" / "scenario.json"
                safe_directory(project, target.parent)
                with target.open("x", encoding="utf-8") as output:
                    json.dump({**feature, "elements": [scenario]}, output, ensure_ascii=False, indent=2)
                statuses = [step.get("result", {}).get("status") for step in scenario.get("steps", [])]
                status = ("failed" if "failed" in statuses else "skipped" if "skipped" in statuses
                          else "passed" if statuses and all(item == "passed" for item in statuses) else "other")
                cases_by_feature.setdefault(design.parents[1], []).append({
                    "name": scenario["name"], "status": status, "duration": 0,
                    "attachments": [{"name": "scenario", "contentType": "application/json",
                                     "path": target.relative_to(project).as_posix()}],
                    "extra": {"caseId": case_id},
                })
                count += 1
    if not count:
        raise ValueError(f"No se encontraron escenarios Cucumber JSON en {reports}")
    for feature_dir in feature_dirs:
        original = feature_dir / "test-results" / run_id / "karate-reports"
        if original.exists():
            raise FileExistsError(f"Ya existen resultados Karate en {original}")
        safe_directory(project, original.parent)
        shutil.copytree(reports, original)
        tests = cases_by_feature[feature_dir]
        now = int(time.time() * 1000)
        summary = {"tests": len(tests), "passed": sum(test["status"] == "passed" for test in tests),
                   "failed": sum(test["status"] == "failed" for test in tests), "pending": 0,
                   "skipped": sum(test["status"] == "skipped" for test in tests),
                   "other": sum(test["status"] == "other" for test in tests), "start": now, "stop": now}
        ctrf = {"reportFormat": "CTRF", "specVersion": "0.1.0", "generatedBy": "organizar_evidencia.py",
                "results": {"tool": {"name": "karate"}, "summary": summary, "tests": tests}}
        output = feature_dir / "reports" / run_id / "ctrf.json"
        safe_directory(project, output.parent)
        with output.open("x", encoding="utf-8") as stream:
            json.dump(ctrf, stream, ensure_ascii=False, indent=2)
    return count


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run_id")
    parser.add_argument("--project", type=Path, default=Path.cwd())
    args = parser.parse_args()
    print(f"Casos organizados: {organize(args.project.resolve(), args.run_id)}")
