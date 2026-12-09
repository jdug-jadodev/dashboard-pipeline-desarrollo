"""Un navegador Chrome por caso y evidencia real de cada ejecución."""
import json
import os
import pathlib
import re
import shutil
import stat
import time
import uuid

import pytest
from selenium import webdriver

CASE_ID = re.compile(r"^(?:TC|SEC|FRAUD|API|A11Y|PERF)-[0-9]+$")


def safe_path(target, create=False):
    """Comprueba cada componente antes de crear carpetas o escribir evidencia."""
    root = pathlib.Path.cwd().absolute()
    canonical_root = root.resolve(strict=True)
    target = target.absolute()
    if not target.is_relative_to(root):
        raise ValueError(f"Destino fuera del proyecto: {target}")
    current = root
    for part in target.relative_to(root).parts:
        current = current / part
        if current.is_symlink() or (os.name == "nt" and current.exists() and
                                    os.lstat(current).st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT):
            raise ValueError(f"Enlace no permitido: {current}")
        if current.exists():
            if not current.resolve(strict=True).is_relative_to(canonical_root):
                raise ValueError(f"Destino fuera del proyecto: {current}")
        elif create:
            current.mkdir()
        else:
            raise ValueError(f"Ruta inexistente: {current}")
    return target


def safe_output(target):
    safe_path(target.parent)
    if target.is_symlink() or (os.name == "nt" and target.exists() and
                               os.lstat(target).st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT):
        raise ValueError(f"Enlace no permitido: {target}")
    if target.exists():
        raise FileExistsError(f"Evidencia previa en {target}")
    return target


def case_design(item):
    marker = item.get_closest_marker("case")
    case_id = marker.args[0] if marker and len(marker.args) == 1 else None
    if not isinstance(case_id, str) or not CASE_ID.fullmatch(case_id):
        raise ValueError(f"{item.nodeid}: falta @pytest.mark.case con un ID válido")
    matches = list(pathlib.Path("resources/qa").glob(f"*/{case_id}/test-case.md"))
    if len(matches) != 1:
        raise ValueError(f"{case_id}: se requiere un único resources/qa/<feature>/{case_id}/test-case.md; encontrados: {len(matches)}")
    design = safe_path(matches[0])
    if not design.is_file():
        raise ValueError(f"Diseño de caso inválido: {design}")
    return design


def pytest_configure(config):
    config.addinivalue_line("markers", "case(id): ID de resources/qa/<feature>/<id>/test-case.md")
    run_id = os.getenv("QA_RUN_ID") or getattr(config, "workerinput", {}).get("qa_run_id") or str(uuid.uuid4())
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", run_id) or run_id.endswith("."):
        raise pytest.UsageError("QA_RUN_ID inválido")
    config.qa_run_id = run_id


def pytest_configure_node(node):
    node.workerinput["qa_run_id"] = node.config.qa_run_id


def pytest_addoption(parser):
    parser.addoption("--env", default=os.getenv("TEST_ENV", "__ENV__"))
    parser.addoption("--base-url-app", default=os.getenv("BASE_URL", "__BASE_URL__"))
    parser.addoption("--grid-url", default=os.getenv("GRID_URL"))
    parser.addoption("--headed", action="store_true")


@pytest.fixture(scope="session")
def base_url(request):
    return request.config.getoption("--base-url-app").rstrip("/")


def secreto(variable: str) -> str:
    """Secretos SOLO desde variables de entorno."""
    valor = os.getenv(variable)
    if not valor:
        raise RuntimeError(f"Falta la variable de entorno {variable}")
    return valor


@pytest.fixture
def driver(request):
    design = case_design(request.node)
    carpeta = design.parent / request.config.qa_run_id / "selenium-python" / "attempt-0"
    if carpeta.exists():
        raise FileExistsError(f"Evidencia previa en {carpeta}; usa otro QA_RUN_ID")
    safe_path(carpeta, create=True)
    opciones = webdriver.ChromeOptions()
    # docker-selenium graba el display del contenedor; headless no produce video útil.
    opciones.add_argument("--window-size=1920,1080")
    opciones.add_argument("--lang=es-CO")
    if os.getenv("CHROME_BINARY"):                 # opcional: navegador corporativo/portable
        opciones.binary_location = os.environ["CHROME_BINARY"]
    if os.getenv("CONTAINER") == "true":
        opciones.add_argument("--no-sandbox")
        opciones.add_argument("--disable-dev-shm-usage")
    grid = request.config.getoption("--grid-url")
    video_dir = os.getenv("QA_VIDEO_DIR")
    if not grid or not video_dir:
        raise pytest.UsageError("Evidencia browser requiere --grid-url y QA_VIDEO_DIR del grabador docker-selenium")
    if not pathlib.Path(video_dir).is_dir():
        raise pytest.UsageError(f"QA_VIDEO_DIR no existe: {video_dir}")
    opciones.set_capability("se:recordVideo", True)
    opciones.set_capability("se:name", design.parent.name)
    opciones.set_capability("goog:loggingPrefs", {"performance": "ALL"})
    opciones.add_experimental_option("perfLoggingPrefs", {"traceCategories": "browser,devtools.timeline,devtools", "enableNetwork": True, "enablePage": True})
    d = webdriver.Remote(command_executor=grid, options=opciones)
    session_id = d.session_id
    d.implicitly_wait(0)                           # solo esperas explícitas
    try:
        yield d
    finally:
        errors = []
        try:
            (carpeta / "screenshot.png").write_bytes(d.get_screenshot_as_png())
        except Exception as exc:
            errors.append(f"screenshot: {exc}")
        try:
            events = d.get_log("performance")
            if not events:
                raise RuntimeError("ChromeDriver no entregó eventos de trace")
            (carpeta / "trace.jsonl").write_text("".join(json.dumps(event, ensure_ascii=False) + "\n" for event in events), encoding="utf-8")
        except Exception as exc:
            errors.append(f"trace: {exc}")
        try:
            d.quit()
        except Exception as exc:
            errors.append(f"quit: {exc}")
        source = pathlib.Path(video_dir)
        previous = None
        for _ in range(30):
            videos = [p for p in source.rglob(f"*{session_id}*.mp4") if p.is_file() and p.stat().st_size > 0]
            if videos:
                size = videos[0].stat().st_size
                if previous == size:
                    shutil.copy2(videos[0], carpeta / "video.mp4")
                    break
                previous = size
            time.sleep(1)
        else:
            errors.append(f"video de sesión {session_id} ausente en {source}")
        if errors:
            pytest.fail("Evidencia incompleta: " + "; ".join(errors))


@pytest.hookimpl(hookwrapper=True)
def pytest_runtest_makereport(item, call):
    """Conserva el resultado del caso para el generador CTRF."""
    resultado = (yield).get_result()
    if resultado.when == "call" and "driver" in item.fixturenames:
        design = case_design(item)
        carpeta = design.parent / item.config.qa_run_id / "selenium-python" / "attempt-0"
        safe_path(carpeta, create=True)
        doc = (item.obj.__doc__ or "").strip()
        priority = re.search(r"\[(critical|high|medium|low)\]", doc, re.I)
        if not priority:
            raise pytest.UsageError(f"{item.nodeid}: docstring sin prioridad")
        safe_output(carpeta / "case.json").write_text(json.dumps({"name": item.name, "caseId": design.parent.name,
            "priority": priority.group(1).lower()}, ensure_ascii=False), encoding="utf-8")
