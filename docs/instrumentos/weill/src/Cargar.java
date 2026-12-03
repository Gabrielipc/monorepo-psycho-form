import java.nio.file.Files;
import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Carga la Prueba No Verbal de Weill, Forma A, por la API del backend.
 *
 * <p>Crea (o reutiliza) el test WEILL y agrega una version nueva en BORRADOR con:
 * <ul>
 *   <li>1 subtest (A) sin limite de tiempo;</li>
 *   <li>60 items W-01 .. W-60, TEXTO_E_IMAGEN + OPCION_UNICA, cada uno con su dibujo y 8 opciones (1..8) con imagen;</li>
 *   <li>1 regla CLAVE_ITEM en el subtest y una clave por item (1 punto por acierto);</li>
 *   <li>1 escala CI ligada al subtest (0..60), que con CLAVE_SIMPLE recibe la suma de aciertos;</li>
 *   <li>baremos de la escala CI: uno por edad de 7 a 16 anos y UN (universitarios) para 17 anos o mas. Cada rango
 *       lleva percentil, clasificacion de Wechsler (1955) y CI equivalente en la interpretacion.</li>
 * </ul>
 * La version usa la estrategia CLAVE_SIMPLE. Con --aprobar la aprueba y con --publicar ademas la publica.
 *
 * <p>Las imagenes NO estan en el repositorio (material protegido del test). Se pasan con --imagenes.
 * Uso: ver README.md. Solo usa la biblioteca estandar de Java 21.
 */
public final class Cargar {

    static final String DEFAULT_BAREMOS = "docs/instrumentos/weill/baremos-fuente.csv";

    private static final String USAGE = """
            Uso (desde la raiz del repositorio):
              javac -d /tmp/weill docs/instrumentos/weill/src/*.java
              java -cp /tmp/weill Cargar --mostrar-baremos
              java -cp /tmp/weill Cargar --solo-validar --imagenes /ruta/weill-template/items
              WEILL_API_USER=... WEILL_API_PASSWORD=... java -cp /tmp/weill Cargar \\
                  --version 1 --imagenes /ruta/weill-template/items [--aprobar | --publicar]

            Opciones:
              --api URL           backend (por defecto $WEILL_API_URL o http://localhost:8080)
              --version N         numero de la version a crear (por defecto 1)
              --baremos CSV       tabla fuente (por defecto %s)
              --imagenes DIR      carpeta con W-NN.png y W-NN-opK.png
              --aprobar           aprueba la version al terminar
              --publicar          aprueba y publica la version al terminar
              --solo-validar      valida baremos e imagenes sin llamar a la API
              --mostrar-baremos   imprime los rangos derivados y termina
            """.formatted(DEFAULT_BAREMOS);

    private Cargar() {
    }

    public static void main(String[] args) {
        System.exit(run(args));
    }

    static int run(String[] args) {
        String api = envOr("WEILL_API_URL", "http://localhost:8080");
        String version = "1";
        Path baremos = Path.of(DEFAULT_BAREMOS);
        Path imagenes = null;
        boolean aprobar = false;
        boolean publicar = false;
        boolean soloValidar = false;
        boolean mostrarBaremos = false;
        try {
            for (int i = 0; i < args.length; i++) {
                switch (args[i]) {
                    case "--api" -> api = value(args, ++i);
                    case "--version" -> version = value(args, ++i);
                    case "--baremos" -> baremos = Path.of(value(args, ++i));
                    case "--imagenes" -> imagenes = Path.of(value(args, ++i));
                    case "--aprobar" -> aprobar = true;
                    case "--publicar" -> publicar = true;
                    case "--solo-validar" -> soloValidar = true;
                    case "--mostrar-baremos" -> mostrarBaremos = true;
                    case "-h", "--help" -> {
                        System.out.print(USAGE);
                        return 0;
                    }
                    default -> throw new IllegalArgumentException("Opcion desconocida: " + args[i]);
                }
            }
            if (aprobar && publicar) {
                throw new IllegalArgumentException("--aprobar y --publicar son excluyentes");
            }
        } catch (IllegalArgumentException e) {
            System.err.println(e.getMessage());
            System.err.print(USAGE);
            return 2;
        }

        if (!Files.isRegularFile(baremos)) {
            System.err.println("No existe " + baremos + ". Ejecuta desde la raiz del repositorio o usa --baremos.");
            return 2;
        }
        Map<String, List<WeillCatalogo.Range>> norms;
        try {
            norms = WeillCatalogo.buildNorms(baremos);
        } catch (Exception e) {
            System.err.println("Baremos invalidos: " + e.getMessage());
            return 1;
        }
        System.out.println("Baremos validos: " + norms.size() + " grupos, rangos 0.." + WeillCatalogo.MAX_SCORE
                + " sin huecos ni solapes, " + WeillCatalogo.CORRECTIONS.size() + " correcciones aplicadas");
        if (mostrarBaremos) {
            printNorms(norms);
            return 0;
        }

        if (imagenes == null) {
            if (soloValidar) {
                return 0;
            }
            System.err.println("Falta --imagenes");
            return 2;
        }
        Map<Integer, WeillCatalogo.ItemImages> images;
        try {
            images = WeillCatalogo.imagePaths(imagenes);
        } catch (Exception e) {
            System.err.println(e.getMessage());
            return 1;
        }
        System.out.println("Imagenes validas: " + WeillCatalogo.ITEM_COUNT + " dibujos y "
                + WeillCatalogo.ITEM_COUNT * WeillCatalogo.OPTION_COUNT + " figuras");
        if (soloValidar) {
            return 0;
        }

        String username = System.getenv("WEILL_API_USER");
        String password = System.getenv("WEILL_API_PASSWORD");
        if (username == null || username.isBlank() || password == null || password.isBlank()) {
            System.err.println("Define WEILL_API_USER y WEILL_API_PASSWORD");
            return 2;
        }

        ApiClient client = new ApiClient(api);
        try {
            client.login(username, password);
            long versionId = load(client, images, norms, version);
            if (aprobar || publicar) {
                client.call("POST", "/test-versions/" + versionId + "/approve");
                System.out.println("Version " + versionId + " aprobada");
            }
            if (publicar) {
                client.call("POST", "/test-versions/" + versionId + "/publish");
                System.out.println("Version " + versionId + " publicada");
            }
        } catch (ApiClient.ApiException e) {
            System.err.println("Error de la API: " + e.getMessage());
            return 1;
        }
        return 0;
    }

    static long findStrategyId(ApiClient client) {
        for (Object entry : ApiClient.asList(client.call("GET", "/scoring/strategies"))) {
            Map<String, Object> strategy = ApiClient.asMap(entry);
            if (WeillCatalogo.STRATEGY_CODE.equals(ApiClient.field(strategy, "code", "codigo"))) {
                if (!Boolean.TRUE.equals(strategy.get("implemented"))) {
                    throw new ApiClient.ApiException("La estrategia " + WeillCatalogo.STRATEGY_CODE
                            + " existe pero no esta implementada en este backend");
                }
                return ApiClient.id(strategy);
            }
        }
        throw new ApiClient.ApiException("No se encontro la estrategia " + WeillCatalogo.STRATEGY_CODE
                + " en GET /scoring/strategies");
    }

    static long findOrCreateTest(ApiClient client) {
        Object data = client.call("GET", "/tests");
        List<Object> tests;
        if (data instanceof Map<?, ?> page) {
            Map<String, Object> map = ApiClient.asMap(page);
            Object content = ApiClient.field(map, "content", "items");
            tests = content == null ? List.of() : ApiClient.asList(content);
        } else {
            tests = data == null ? List.of() : ApiClient.asList(data);
        }
        for (Object entry : tests) {
            Map<String, Object> test = ApiClient.asMap(entry);
            if (WeillCatalogo.TEST_CODE.equals(ApiClient.field(test, "code", "codigoTest", "codigo"))) {
                long id = ApiClient.id(test);
                System.out.println("Test " + WeillCatalogo.TEST_CODE + " existente: id " + id);
                return id;
            }
        }
        Object created = client.call("POST", "/tests", Json.obj(
                "code", WeillCatalogo.TEST_CODE,
                "name", WeillCatalogo.TEST_NAME,
                "description", WeillCatalogo.TEST_DESCRIPTION));
        long id = ApiClient.id(created);
        System.out.println("Test " + WeillCatalogo.TEST_CODE + " creado: id " + id);
        return id;
    }

    static long load(ApiClient client, Map<Integer, WeillCatalogo.ItemImages> images,
            Map<String, List<WeillCatalogo.Range>> norms, String versionNumber) {
        long strategyId = findStrategyId(client);
        long testId = findOrCreateTest(client);

        long versionId = ApiClient.id(client.call("POST", "/tests/" + testId + "/versions", Json.obj(
                "number", versionNumber,
                "strategyId", strategyId,
                "instructions", WeillCatalogo.INSTRUCTIONS,
                "timeLimitSeconds", null,
                "randomizeSubtests", false,
                "randomizeItems", false)));
        System.out.println("Version " + versionNumber + " creada: id " + versionId);

        long subtestId = ApiClient.id(client.call("POST", "/test-versions/" + versionId + "/subtests", Json.obj(
                "code", WeillCatalogo.SUBTEST_CODE,
                "name", "Forma A",
                "instructions", WeillCatalogo.INSTRUCTIONS,
                "order", 1,
                "timeLimitSeconds", null,
                "randomizeItems", false,
                "randomizeOptions", false,
                "required", true)));

        long dimensionId = ApiClient.id(client.call("POST", "/test-versions/" + versionId + "/dimensions", Json.obj(
                "code", WeillCatalogo.DIMENSION_CODE,
                "name", "Inteligencia no verbal",
                "description", "Aciertos de la Forma A (1 punto por ítem). "
                        + "Se interpreta con el baremo por edad o grupo.",
                "subtestId", subtestId,
                "order", 1,
                "minScore", 0,
                "maxScore", WeillCatalogo.MAX_SCORE)));

        long ruleId = ApiClient.id(client.call("POST", "/subtests/" + subtestId + "/scoring-rules", Json.obj(
                "strategyId", strategyId,
                "ruleType", "CLAVE_ITEM",
                "itemId", null,
                "priority", 1,
                "parametersJson", "{}",
                "observation", "Clave 2-8-7-4-5-6-8-4-4-7-3-2 por página. Cada ítem correcto vale 1 punto.",
                "active", true)));

        for (int n = 1; n <= WeillCatalogo.ITEM_COUNT; n++) {
            String code = String.format("W-%02d", n);
            long itemId = ApiClient.id(client.call("POST", "/subtests/" + subtestId + "/items", Json.obj(
                    "code", code,
                    "itemType", "TEXTO_E_IMAGEN",
                    "responseType", "OPCION_UNICA",
                    "prompt", WeillCatalogo.ITEM_PROMPT,
                    "order", n,
                    "baseScore", 1,
                    "required", true)));
            client.upload("/items/" + itemId + "/images", images.get(n).item(),
                    fields("order", "1", "altText", "Dibujo del ítem " + n, "role", "ENUNCIADO"),
                    "weill-item-" + itemId);
            long[] optionIds = new long[WeillCatalogo.OPTION_COUNT + 1];
            for (int k = 1; k <= WeillCatalogo.OPTION_COUNT; k++) {
                optionIds[k] = ApiClient.id(client.call("POST", "/items/" + itemId + "/options", Json.obj(
                        "code", String.valueOf(k),
                        "text", String.valueOf(k),
                        "order", k)));
                // El texto alternativo no describe la figura para no revelar la respuesta.
                client.upload("/options/" + optionIds[k] + "/images", images.get(n).options().get(k - 1),
                        fields("order", "1", "altText", "Figura " + k), "weill-option-" + optionIds[k]);
            }
            client.call("POST", "/items/" + itemId + "/answer-key", Json.obj(
                    "ruleId", ruleId,
                    "correctOptionId", optionIds[WeillCatalogo.keyFor(n)],
                    "score", 1,
                    "requiresManualReview", false));
            if (n % 12 == 0) {
                System.out.println("  " + n + " items cargados (pagina " + (n / 12 + 1) + " del cuadernillo)");
            }
        }

        for (WeillCatalogo.Group group : WeillCatalogo.LOADED_GROUPS) {
            long baremoId = ApiClient.id(client.call("POST", "/baremos", Json.obj(
                    "versionId", versionId,
                    "dimensionId", dimensionId,
                    "code", group.code(),
                    "name", group.name(),
                    "description", "Baremos para el test no verbal de Pierre Gilles Weill. "
                            + "Percentil a CI de Wechsler (1955).",
                    "normativeGroup", group.name(),
                    "minAge", group.minAge(),
                    "maxAge", group.maxAge())));
            for (WeillCatalogo.Range range : norms.get(group.source())) {
                client.call("POST", "/baremos/" + baremoId + "/ranges", Json.obj(
                        "minScore", range.minScore(),
                        "maxScore", range.maxScore(),
                        "percentile", range.percentile(),
                        "category", range.category(),
                        "interpretation", range.interpretation(),
                        "recommendation", null,
                        "order", range.order()));
            }
        }
        System.out.println("Baremos cargados: " + String.join(", ",
                WeillCatalogo.LOADED_GROUPS.stream().map(WeillCatalogo.Group::code).toList()));
        return versionId;
    }

    static void printNorms(Map<String, List<WeillCatalogo.Range>> norms) {
        norms.forEach((group, ranges) -> {
            System.out.println();
            System.out.println(group + (WeillCatalogo.isLoaded(group) ? "" : "  (no se carga)"));
            for (WeillCatalogo.Range range : ranges) {
                String percentile = range.percentile() == null ? "-" : "P" + range.percentile();
                System.out.printf("  %2d-%-2d  %4s  %s%n", range.minScore(), range.maxScore(), percentile,
                        range.category());
            }
        });
    }

    private static Map<String, String> fields(String... keysAndValues) {
        Map<String, String> map = new LinkedHashMap<>();
        for (int i = 0; i < keysAndValues.length; i += 2) {
            map.put(keysAndValues[i], keysAndValues[i + 1]);
        }
        return map;
    }

    static String value(String[] args, int index) {
        if (index >= args.length) {
            throw new IllegalArgumentException("Falta el valor de " + args[index - 1]);
        }
        return args[index];
    }

    static String envOr(String name, String fallback) {
        String value = System.getenv(name);
        return value == null || value.isBlank() ? fallback : value;
    }
}
