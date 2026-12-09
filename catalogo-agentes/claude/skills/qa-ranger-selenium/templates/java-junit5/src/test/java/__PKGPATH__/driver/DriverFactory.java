package __PKG__.driver;

import __PKG__.config.Config;
import java.net.MalformedURLException;
import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Map;
import java.util.logging.Level;
import org.openqa.selenium.Capabilities;
import org.openqa.selenium.WebDriver;
import org.openqa.selenium.chrome.ChromeOptions;
import org.openqa.selenium.logging.LogType;
import org.openqa.selenium.logging.LoggingPreferences;
import org.openqa.selenium.remote.RemoteWebDriver;

/** Un Chrome remoto por hilo y sesión de video docker-selenium por caso. */
public final class DriverFactory {
  private static final ThreadLocal<WebDriver> DRIVER = new ThreadLocal<>();
  private static final ThreadLocal<String> SESSION = new ThreadLocal<>();

  private DriverFactory() {}

  public static WebDriver iniciar() {
    if (DRIVER.get() != null) {
      throw new IllegalStateException("Ya hay un WebDriver en este hilo: falta cerrar() en el teardown");
    }
    Capabilities opciones = opciones();
    if (Config.gridUrl() == null || System.getenv("QA_VIDEO_DIR") == null)
      throw new IllegalStateException("Evidencia browser requiere gridUrl y QA_VIDEO_DIR del grabador docker-selenium");
    if (!Files.isDirectory(Path.of(System.getenv("QA_VIDEO_DIR"))))
      throw new IllegalStateException("QA_VIDEO_DIR no existe: " + System.getenv("QA_VIDEO_DIR"));
    if (!"chrome".equals(Config.browser()))
      throw new IllegalStateException("Trace ChromeDriver requiere browser=chrome");
    WebDriver driver;
    try {
      driver = new RemoteWebDriver(URI.create(Config.gridUrl()).toURL(), opciones);
    } catch (MalformedURLException e) {
      throw new IllegalArgumentException("gridUrl inválida: " + Config.gridUrl(), e);
    }
    driver.manage().timeouts().implicitlyWait(Duration.ZERO);   // solo esperas explícitas
    driver.manage().timeouts().pageLoadTimeout(Duration.ofSeconds(30));
    DRIVER.set(driver);
    SESSION.set(((RemoteWebDriver) driver).getSessionId().toString());
    return driver;
  }

  public static WebDriver actual() {
    WebDriver d = DRIVER.get();
    if (d == null) throw new IllegalStateException("No hay WebDriver iniciado en este hilo");
    return d;
  }

  public static boolean activo() {
    return DRIVER.get() != null;
  }

  public static String sessionId() { return SESSION.get(); }

  public static void cerrar() {
    WebDriver d = DRIVER.get();
    if (d != null) {
      try {
        d.quit();
      } finally {
        DRIVER.remove();
        SESSION.remove();
      }
    }
  }

  private static Capabilities opciones() {
    ChromeOptions o = new ChromeOptions();
    // El grabador docker-selenium requiere navegador con display.
    o.addArguments("--window-size=1920,1080", "--lang=es-CO");
    String binario = System.getenv("CHROME_BINARY");
    if (binario != null && !binario.isBlank()) o.setBinary(binario);
    if ("true".equals(System.getenv("CONTAINER"))) o.addArguments("--no-sandbox", "--disable-dev-shm-usage");
    o.setCapability("se:recordVideo", true);
    LoggingPreferences logs = new LoggingPreferences();
    logs.enable(LogType.PERFORMANCE, Level.ALL);
    o.setCapability(ChromeOptions.LOGGING_PREFS, logs);
    o.setExperimentalOption("perfLoggingPrefs", Map.of("traceCategories", "browser,devtools.timeline,devtools", "enableNetwork", true, "enablePage", true));
    return o;
  }
}
