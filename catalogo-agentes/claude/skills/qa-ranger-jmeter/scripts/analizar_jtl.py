#!/usr/bin/env python3
"""
Analiza resultados de JMeter (.jtl en CSV): estadísticas por etiqueta, veredicto contra un SLA,
comparación con una ejecución base (regresión) y salida para CI.

Uso:
  python analizar_jtl.py resultados.jtl [--sla sla.json] [--base base.jtl]
                         [--excluir-inicio SEG] [--solo-transacciones]
                         [--md resumen.md] [--junit junit-sla.xml] [--json]
                         [--ctrf resources/qa/<feature>/reports/RUN_ID/ctrf.json --case-id PERF-01]

- Percentiles por el método de rango más cercano (nearest-rank), el mismo criterio que las
  columnas "90% Line" del Aggregate Report de JMeter.
- Transacciones: filas de Transaction Controllers (responseMessage "Number of samples in transaction")
  o, si no se detectan, etiquetas que empiezan por dos dígitos y guion bajo (convención 01_Login).
- Código de salida: 1 si algún criterio del SLA o de regresión falla; 2 si el archivo no es válido.

sla.json:
{
  "global": {"error_pct_max": 1.0},
  "transacciones": {"01_Login": {"p95_ms": 800, "p99_ms": 1500, "error_pct_max": 0.5, "throughput_min": 1.0}},
  "regresion": {"p95_tolerancia_pct": 10, "p95_min_diferencia_ms": 50}
}
"""
import argparse
import os
import csv
import json
import math
import re
import signal
import sys
import time
import tempfile
from contextlib import contextmanager
from collections import defaultdict
from pathlib import Path
from xml.sax.saxutils import escape, quoteattr

COLUMNAS_DEFECTO = ["timeStamp", "elapsed", "label", "responseCode", "responseMessage", "threadName", "dataType",
                    "success", "failureMessage", "bytes", "sentBytes", "grpThreads", "allThreads", "URL",
                    "Latency", "IdleTime", "Connect"]
MARCA_TX = "Number of samples in transaction"


def leer(path: Path):
    with path.open(newline="", encoding="utf-8", errors="replace") as fh:
        primera = fh.readline()
        fh.seek(0)
        if primera.lstrip().startswith("<"):
            raise ValueError(f"{path}: formato XML no soportado; usar jmeter.save.saveservice.output_format=csv")
        tiene_encabezado = "timeStamp" in primera and "elapsed" in primera
        lector = csv.DictReader(fh) if tiene_encabezado else csv.DictReader(fh, fieldnames=COLUMNAS_DEFECTO)
        filas = []
        for r in lector:
            if r.get("timeStamp") in (None, "", "timeStamp"):
                continue
            try:
                filas.append({
                    "ts": int(float(r["timeStamp"])), "elapsed": int(float(r["elapsed"])), "label": r["label"],
                    "code": r.get("responseCode", ""), "msg": r.get("responseMessage", "") or "",
                    "ok": str(r.get("success", "")).strip().lower() == "true",
                    "fail": r.get("failureMessage", "") or "", "hilos": int(float(r.get("allThreads") or 0)),
                })
            except (KeyError, ValueError) as e:
                raise ValueError(f"{path}: fila inválida ({e}). ¿Es un JTL CSV de JMeter?") from e
    if not filas:
        raise ValueError(f"{path}: sin muestras")
    return filas


def percentil(ordenados, p):
    if not ordenados:
        return 0
    k = max(1, math.ceil(p / 100 * len(ordenados)))
    return ordenados[k - 1]


def estadisticas(filas, excluir_inicio=0, solo_tx=False):
    t0 = min(f["ts"] for f in filas)
    filas = [f for f in filas if f["ts"] >= t0 + excluir_inicio * 1000]
    if not filas:
        raise ValueError("sin muestras después de excluir el inicio")
    tx_labels = {f["label"] for f in filas if f["msg"].startswith(MARCA_TX)}
    if not tx_labels:
        tx_labels = {f["label"] for f in filas if re.match(r"^\d{2}_", f["label"])}
    if solo_tx and tx_labels:
        filas = [f for f in filas if f["label"] in tx_labels]
    por = defaultdict(list)
    for f in filas:
        por[f["label"]].append(f)
    inicio = min(f["ts"] for f in filas)
    fin = max(f["ts"] + f["elapsed"] for f in filas)
    dur = max((fin - inicio) / 1000, 0.001)

    def calc(lista):
        t = sorted(x["elapsed"] for x in lista)
        err = sum(1 for x in lista if not x["ok"])
        return {"muestras": len(lista), "errores": err, "error_pct": round(100 * err / len(lista), 3),
                "avg_ms": round(sum(t) / len(t), 1), "p50_ms": percentil(t, 50), "p90_ms": percentil(t, 90),
                "p95_ms": percentil(t, 95), "p99_ms": percentil(t, 99), "max_ms": t[-1],
                "throughput": round(len(lista) / dur, 3)}

    stats = {lab: calc(l) for lab, l in sorted(por.items())}
    stats_glob = calc(filas)
    errores = defaultdict(int)
    for f in filas:
        if not f["ok"]:
            errores[(f["label"], f["code"], (f["fail"] or f["msg"])[:90])] += 1
    hilos_prom = sum(f["hilos"] for f in filas) / len(filas)
    return {"stats": stats, "global": stats_glob, "duracion_s": round(dur, 1), "transacciones": sorted(tx_labels),
            "errores": sorted(errores.items(), key=lambda kv: -kv[1]), "hilos_promedio": round(hilos_prom, 1),
            "excluido_inicio_s": excluir_inicio}


def evaluar(res, sla, base):
    checks = []   # (nombre, ok, detalle)
    g = res["global"]
    gl = (sla or {}).get("global", {})
    if "error_pct_max" in gl:
        checks.append(("global · errores", g["error_pct"] <= gl["error_pct_max"], f"{g['error_pct']}% (máx {gl['error_pct_max']}%)"))
    for tx, crit in (sla or {}).get("transacciones", {}).items():
        s = res["stats"].get(tx)
        if s is None:
            checks.append((f"{tx} · presente", False, "la transacción no aparece en los resultados"))
            continue
        for clave, op, unidad in (("avg_ms", "<=", "ms"), ("p50_ms", "<=", "ms"), ("p90_ms", "<=", "ms"), ("p95_ms", "<=", "ms"),
                                  ("p99_ms", "<=", "ms"), ("error_pct_max", "<=", "%"), ("throughput_min", ">=", "/s")):
            if clave not in crit:
                continue
            real = s["error_pct"] if clave == "error_pct_max" else s["throughput"] if clave == "throughput_min" else s[clave]
            limite = crit[clave]
            ok = real <= limite if op == "<=" else real >= limite
            nom = clave.replace("_max", "").replace("_min", "")
            checks.append((f"{tx} · {nom}", ok, f"{real}{unidad} ({'máx' if op == '<=' else 'mín'} {limite}{unidad})"))
    if base is not None:
        reg = (sla or {}).get("regresion", {})
        tol = reg.get("p95_tolerancia_pct", 10)
        min_abs = reg.get("p95_min_diferencia_ms", 50)   # evita falsas alarmas por ruido en tiempos muy bajos
        for tx, s in res["stats"].items():
            b = base["stats"].get(tx)
            if not b or (res["transacciones"] and tx not in res["transacciones"]):
                continue
            dif = s["p95_ms"] - b["p95_ms"]
            cambio = round(100 * dif / b["p95_ms"], 1) if b["p95_ms"] else (0.0 if dif <= 0 else float("inf"))
            regresion = cambio > tol and dif > min_abs
            checks.append((f"{tx} · regresión p95", not regresion,
                           f"{b['p95_ms']} → {s['p95_ms']} ms ({cambio:+}%, {dif:+} ms; falla si > +{tol}% y > +{min_abs} ms)"))
    return checks


def markdown(res, checks, base):
    L = [f"# Resultados de rendimiento", "",
         f"Duración analizada: {res['duracion_s']} s · Muestras: {res['global']['muestras']} · Errores: {res['global']['error_pct']}% · "
         f"Throughput: {res['global']['throughput']}/s · Hilos activos promedio: {res['hilos_promedio']}"
         + (f" · Excluidos los primeros {res['excluido_inicio_s']} s" if res["excluido_inicio_s"] else ""), "",
         "| Etiqueta | Muestras | Error % | Prom | p50 | p90 | p95 | p99 | Máx | Throughput/s |",
         "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|"]
    for lab, s in res["stats"].items():
        marca = " **(tx)**" if lab in res["transacciones"] else ""
        L.append(f"| {lab}{marca} | {s['muestras']} | {s['error_pct']} | {s['avg_ms']} | {s['p50_ms']} | {s['p90_ms']} | "
                 f"{s['p95_ms']} | {s['p99_ms']} | {s['max_ms']} | {s['throughput']} |")
    if checks:
        ok = all(c[1] for c in checks)
        L += ["", f"## Veredicto: {'✅ APROBADO' if ok else '❌ NO APROBADO'}", "", "| Criterio | Resultado | Detalle |", "|---|---|---|"]
        L += [f"| {n} | {'✅' if o else '❌'} | {d} |" for n, o, d in checks]
    if res["errores"]:
        L += ["", "## Errores principales", "", "| Etiqueta | Código | Mensaje | Cantidad |", "|---|---|---|---:|"]
        L += [f"| {lab} | {code} | {msg.replace('|', '/')} | {n} |" for (lab, code, msg), n in res["errores"][:10]]
    L += ["", "> Percentiles por rango más cercano. Verifica que el generador no fue el cuello de botella antes de concluir (resources/12)."]
    return "\n".join(L) + "\n"


def junit(checks):
    fallos = sum(1 for c in checks if not c[1])
    x = [f'<?xml version="1.0" encoding="UTF-8"?>', f'<testsuite name="SLA rendimiento" tests="{len(checks)}" failures="{fallos}">']
    for n, ok, d in checks:
        x.append(f'  <testcase classname="rendimiento" name={quoteattr(n)}>' + ("" if ok else f'<failure message={quoteattr(d)}/>') + "</testcase>")
    x.append("</testsuite>")
    return "\n".join(x) + "\n"


def ctrf(case_id, priority, jtl, md, res, checks, sla, error=None):
    """Representa el veredicto agregado del caso; no crea tests por sampler ni por SLA."""
    passed = error is None and bool(checks) and all(ok for _, ok, _ in checks)
    sla_data = sla if isinstance(sla, dict) else {}
    attachments = []
    for name, file, content_type in (("jtl", jtl, "text/csv"), ("analisis", md, "text/markdown")):
        if file and Path(file).is_file():
            try:
                relative = Path(file).resolve().relative_to(Path.cwd().resolve())
            except ValueError:
                continue
            if relative.parts[:2] == ("resources", "qa"):
                attachments.append({"name": name, "contentType": content_type, "path": relative.as_posix()})
    measured = {}
    if res:
        for label, stats in (("global", res["global"]), *res["stats"].items()):
            measured[label] = {
                key: {"value": value, "unit": ("ms" if key.endswith("_ms") else "%" if key == "error_pct" else "muestras/s" if key == "throughput" else "muestras")}
                for key, value in stats.items() if key != "errores"
            }
    now = int(time.time() * 1000)
    threshold_units = {"error_pct_max": "%", "throughput_min": "muestras/s",
                       "p95_tolerancia_pct": "%", "p95_min_diferencia_ms": "ms"}
    groups = sla_data.get("transacciones", {})
    if isinstance(groups, dict):
        for group in groups.values():
            if isinstance(group, dict):
                threshold_units.update({key: "ms" for key in group if key.endswith("_ms")})
    return {
        "reportFormat": "CTRF", "specVersion": "0.1.0", "generatedBy": "analizar_jtl.py",
        "results": {
            "tool": {"name": "jmeter"},
            "summary": {"tests": 1, "passed": int(passed), "failed": int(not passed), "pending": 0,
                        "skipped": 0, "other": 0, "start": now, "stop": now},
            "tests": [{
                "name": f"{case_id} [{priority}] SLA rendimiento", "status": "passed" if passed else "failed",
                "duration": 0, "suite": ["SLA rendimiento"], "attachments": attachments,
                "extra": {"caseId": case_id, "samples": res["global"]["muestras"] if res else 0,
                          "measured": measured, "thresholds": sla, "thresholdUnits": threshold_units,
                          "checks": [{"name": name, "passed": ok, "detail": detail} for name, ok, detail in checks],
                          **({"error": error} if error else {})},
            }],
        },
    }


def safe_directory(root, target):
    root = root.absolute()
    canonical_root = root.resolve(strict=True)
    current = root
    for part in target.relative_to(root).parts:
        current = current / part
        if current.is_symlink():
            raise ValueError(f"Enlace no permitido: {current}")
        if current.exists():
            if not current.is_dir() or not current.resolve().is_relative_to(canonical_root):
                raise ValueError(f"Destino fuera del proyecto: {current}")
        else:
            current.mkdir()


def safe_output(root, file):
    file = file.absolute()
    safe_directory(root, file.parent)
    if file.is_symlink():
        raise ValueError(f"Enlace no permitido: {file}")
    return file


@contextmanager
def report_lock(output):
    lock = output.parent / (output.name + ".lock")
    if lock.is_symlink():
        raise ValueError(f"Enlace no permitido: {lock}")
    with lock.open("a+b") as stream:
        if os.name == "nt":
            import msvcrt
            stream.write(b"0")
            stream.flush()
            stream.seek(0)
            msvcrt.locking(stream.fileno(), msvcrt.LK_LOCK, 1)
            try:
                yield
            finally:
                stream.seek(0)
                msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
        else:
            import fcntl
            fcntl.flock(stream.fileno(), fcntl.LOCK_EX)
            try:
                yield
            finally:
                fcntl.flock(stream.fileno(), fcntl.LOCK_UN)


def write_ctrf(output, report):
    root = Path.cwd().absolute()
    output = safe_output(root, output)
    with report_lock(output):
        write_ctrf_locked(output, report)


def write_ctrf_locked(output, report):
    safe_directory(Path.cwd(), output.parent)
    if output.is_symlink():
        raise ValueError(f"Enlace no permitido: {output}")
    if output.exists():
        previous = json.loads(output.read_text(encoding="utf-8"))
        if previous.get("reportFormat") != "CTRF" or previous.get("results", {}).get("tool", {}).get("name") != "jmeter":
            raise ValueError(f"CTRF previo inválido: {output}")
        tests = previous["results"]["tests"]
        case_id = report["results"]["tests"][0]["extra"]["caseId"]
        if any(test.get("extra", {}).get("caseId") == case_id for test in tests):
            raise ValueError(f"Caso duplicado en CTRF: {case_id}")
        tests.extend(report["results"]["tests"])
        summary = previous["results"]["summary"]
        summary["tests"] = len(tests)
        summary["passed"] = sum(test["status"] == "passed" for test in tests)
        summary["failed"] = sum(test["status"] == "failed" for test in tests)
        summary["stop"] = max(summary["stop"], report["results"]["summary"]["stop"])
        report = previous
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", dir=output.parent, delete=False) as stream:
        temporary = Path(stream.name)
        try:
            stream.write(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
        except BaseException:
            temporary.unlink(missing_ok=True)
            raise
    os.replace(temporary, output)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("jtl", nargs="?")
    ap.add_argument("--check-destination")
    ap.add_argument("--sla")
    ap.add_argument("--base")
    ap.add_argument("--excluir-inicio", type=int, default=0)
    ap.add_argument("--solo-transacciones", action="store_true")
    ap.add_argument("--md")
    ap.add_argument("--junit")
    ap.add_argument("--ctrf", help="Ruta del CTRF del caso en resources/qa/<feature>/reports/<runId>/ctrf.json")
    ap.add_argument("--case-id", help="ID PERF-<n> del caso ejecutado")
    ap.add_argument("--priority", choices=("critical", "high", "medium", "low"), default="high")
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args()
    if a.check_destination:
        safe_directory(Path.cwd(), Path(a.check_destination).absolute().parent)
        safe_directory(Path.cwd(), Path(a.check_destination).absolute())
        return
    if not a.jtl:
        ap.error("jtl requerido")
    for file in (a.md, a.junit, a.ctrf):
        if file:
            safe_output(Path.cwd(), Path(file))
    if a.ctrf and (not a.case_id or not re.fullmatch(r"PERF-[0-9]+", a.case_id)):
        ap.error("--ctrf requiere --case-id PERF-<n>")
    if a.ctrf:
        designs = list(Path("resources/qa").glob(f"*/{a.case_id}/test-case.md"))
        if len(designs) != 1:
            ap.error(f"{a.case_id}: se requiere un único resources/qa/<feature>/{a.case_id}/test-case.md; encontrados: {len(designs)}")
        safe_directory(Path.cwd(), designs[0].parent.absolute())
        run_id = Path(a.ctrf).parent.name
        expected = Path("resources/qa") / designs[0].parents[1].name / "reports" / run_id / "ctrf.json"
        if Path(a.ctrf).absolute() != expected.absolute():
            ap.error(f"CTRF de {a.case_id} debe escribirse en {expected}")
    sla = None
    try:
        sla = json.loads(Path(a.sla).read_text(encoding="utf-8")) if a.sla else None
        res = estadisticas(leer(Path(a.jtl)), a.excluir_inicio, a.solo_transacciones)
        base = estadisticas(leer(Path(a.base)), a.excluir_inicio, a.solo_transacciones) if a.base else None
        checks = evaluar(res, sla, base)
    except (ValueError, OSError, TypeError, AttributeError) as exc:
        error = str(exc)
        if a.md:
            Path(a.md).write_text(f"# Análisis inválido\n\n{error}\n", encoding="utf-8")
        if a.ctrf:
            output = Path(a.ctrf)
            write_ctrf(output, ctrf(a.case_id, a.priority, a.jtl, a.md, None, [], sla, error))
        print(error, file=sys.stderr)
        sys.exit(2)
    md = markdown(res, checks, base)
    if a.md:
        Path(a.md).write_text(md, encoding="utf-8")
    if a.junit:
        Path(a.junit).write_text(junit(checks), encoding="utf-8")
    if a.ctrf:
        output = Path(a.ctrf)
        write_ctrf(output, ctrf(a.case_id, a.priority, a.jtl, a.md, res, checks, sla))
    if a.json:
        print(json.dumps({**res, "errores": [{"label": k[0], "codigo": k[1], "mensaje": k[2], "n": n} for k, n in res["errores"]],
                          "criterios": [{"criterio": n, "ok": o, "detalle": d} for n, o, d in checks]}, ensure_ascii=False, indent=2))
    else:
        print(md)
    sys.exit(0 if all(c[1] for c in checks) and (checks or not a.ctrf) else 1)


if __name__ == "__main__":
    if hasattr(signal, "SIGPIPE"):
        signal.signal(signal.SIGPIPE, signal.SIG_DFL)
    main()
