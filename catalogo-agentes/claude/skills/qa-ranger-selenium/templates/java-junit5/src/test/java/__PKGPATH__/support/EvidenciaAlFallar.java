package __PKG__.support;

import __PKG__.driver.DriverFactory;
import java.nio.charset.StandardCharsets;
import java.nio.file.LinkOption;
import java.nio.file.Files;
import java.nio.file.Path;
import java.io.IOException;
import java.util.stream.Stream;
import java.util.List;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.extension.ExtensionContext;
import org.junit.jupiter.api.extension.LifecycleMethodExecutionExceptionHandler;
import org.openqa.selenium.OutputType;
import org.openqa.selenium.TakesScreenshot;
import org.openqa.selenium.logging.LogEntry;
import org.openqa.selenium.logging.LogType;
import org.openqa.selenium.remote.RemoteWebDriver;

/** Captura en cada caso. ChromeDriver entrega trace real; docker-selenium entrega video por sesión. */
public class EvidenciaAlFallar implements LifecycleMethodExecutionExceptionHandler {
  private static final Pattern CASE_ID = Pattern.compile("\\b(?:TC|SEC|FRAUD|API|A11Y|PERF)-[0-9]+\\b");
  private static final Pattern PRIORITY = Pattern.compile("\\[(critical|high|medium|low)\\]");
  private static final String RUN_ID = System.getenv("QA_RUN_ID") == null ? UUID.randomUUID().toString() : System.getenv("QA_RUN_ID");

  private static Path safePath(Path target, boolean create) throws IOException {
    Path root = Path.of("").toAbsolutePath().normalize();
    Path canonicalRoot = root.toRealPath();
    target = target.toAbsolutePath().normalize();
    if (!target.startsWith(root)) throw new IllegalArgumentException("Destino fuera del proyecto: " + target);
    Path current = root;
    for (Path part : root.relativize(target)) {
      current = current.resolve(part);
      if (Files.isSymbolicLink(current)) throw new IllegalArgumentException("Enlace no permitido: " + current);
      if (Files.exists(current, LinkOption.NOFOLLOW_LINKS)) {
        // toRealPath también detecta junctions de Windows que no siempre son symbolic links Java.
        if (!current.toRealPath().equals(canonicalRoot.resolve(root.relativize(current))))
          throw new IllegalArgumentException("Enlace no permitido: " + current);
      } else if (create) {
        Files.createDirectory(current);
      } else {
        throw new IllegalArgumentException("Ruta inexistente: " + current);
      }
    }
    return target;
  }

  static Path design(String name) {
    Matcher id = CASE_ID.matcher(name);
    if (!id.find()) throw new IllegalArgumentException("El @DisplayName debe incluir el ID del caso");
    if (!RUN_ID.matches("[A-Za-z0-9][A-Za-z0-9._-]*") || RUN_ID.endsWith("."))
      throw new IllegalArgumentException("QA_RUN_ID inválido");
    Path root = Path.of("resources", "qa");
    try (Stream<Path> features = Files.list(root)) {
      List<Path> matches = features.filter(Files::isDirectory)
          .map(feature -> feature.resolve(id.group()).resolve("test-case.md"))
          .filter(Files::isRegularFile).toList();
      if (matches.size() != 1) throw new IllegalArgumentException(
          id.group() + ": se requiere un único resources/qa/<feature>/" + id.group()
              + "/test-case.md; encontrados: " + matches.size());
      Path design = safePath(matches.get(0), false);
      if (!Files.isRegularFile(design, LinkOption.NOFOLLOW_LINKS))
        throw new IllegalArgumentException("Diseño de caso inválido: " + design);
      return design;
    } catch (java.io.IOException error) {
      throw new IllegalStateException("No se pudo buscar el caso " + id.group(), error);
    }
  }

  static void capturar(String name) {
    Path dir = design(name).getParent().resolve(RUN_ID).resolve("selenium-java").resolve("attempt-0");
    Matcher priority = PRIORITY.matcher(name);
    if (!priority.find()) throw new IllegalArgumentException("El @DisplayName debe incluir [priority]");
    try {
      safePath(dir, true);
      for (String file : List.of("case.json", "screenshot.png", "trace.jsonl", "video.mp4"))
        if (Files.exists(dir.resolve(file), LinkOption.NOFOLLOW_LINKS))
          throw new IllegalStateException("Evidencia previa en " + dir.resolve(file));
      RemoteWebDriver d = (RemoteWebDriver) DriverFactory.actual();
      String session = DriverFactory.sessionId();
      Files.write(dir.resolve("screenshot.png"), ((TakesScreenshot) d).getScreenshotAs(OutputType.BYTES));
      List<LogEntry> events = d.manage().logs().get(LogType.PERFORMANCE).getAll();
      if (events.isEmpty()) throw new IllegalStateException("ChromeDriver no entregó eventos de trace");
      StringBuilder trace = new StringBuilder();
      for (LogEntry event : events) trace.append(event.getMessage()).append('\n');
      Files.writeString(dir.resolve("trace.jsonl"), trace.toString(), StandardCharsets.UTF_8);
      DriverFactory.cerrar();
      Path source = Path.of(System.getenv("QA_VIDEO_DIR"));
      Path video = null;
      long previous = -1;
      for (int retry = 0; retry < 30 && video == null; retry++) {
        try (var files = Files.walk(source)) {
          Path candidate = files.filter(Files::isRegularFile).filter(p -> p.getFileName().toString().endsWith(".mp4")
              && p.getFileName().toString().contains(session)).filter(p -> {
                try { return Files.size(p) > 0; } catch (Exception e) { return false; }
              }).findFirst().orElse(null);
          if (candidate != null) {
            long size = Files.size(candidate);
            if (size == previous) video = candidate;
            previous = size;
          }
        }
        if (video == null) Thread.sleep(1000);
      }
      if (video == null) throw new IllegalStateException("Video de sesión " + session + " ausente en " + source);
      Files.copy(video, dir.resolve("video.mp4"));
      String id = dir.getParent().getParent().getParent().getFileName().toString();
      Files.writeString(dir.resolve("case.json"), "{\"caseId\":\"" + id + "\",\"priority\":\""
          + priority.group(1) + "\",\"name\":\"" + name.replace("\\", "\\\\").replace("\"", "\\\"") + "\"}", StandardCharsets.UTF_8);
    } catch (Exception e) {
      DriverFactory.cerrar();
      throw new IllegalStateException("Evidencia incompleta en " + dir, e);
    }
  }

  @Override
  public void handleBeforeEachMethodExecutionException(ExtensionContext ctx, Throwable cause) throws Throwable {
    if (DriverFactory.activo()) {
      try { capturar(ctx.getDisplayName()); } catch (Exception error) { cause.addSuppressed(error); }
    }
    throw cause;
  }
}
