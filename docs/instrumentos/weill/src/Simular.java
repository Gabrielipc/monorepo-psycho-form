import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/**
 * Aplica protocolos ficticios a una version publicada de Weill y compara la calificacion con el calculo a mano.
 *
 * <p>Para cada protocolo: crea una sesion, asigna un participante, responde los 60 items por la API del
 * participante, finaliza el intento, lo califica (POST /attempts/{id}/score) y compara puntaje directo, percentil y
 * categoria con el valor esperado. El percentil esperado depende de la edad del participante al aplicar: pasala con
 * --edad.
 *
 * <p>Protocolos (resueltos a mano con la clave 2-8-7-4-5-6-8-4-4-7-3-2 por pagina; ninguna clave es 1):
 * <pre>
 *   perfecto  Responde la clave en los 60 items                              -> 60
 *   alto      Responde la clave en W-01..W-52 y la opcion 1 en el resto       -> 52
 *   medio     Responde la clave en W-01..W-36 (paginas 2 a 4) y 1 en el resto -> 36
 *   bajo      Responde siempre la opcion 1                                     -> 0
 * </pre>
 * Con --edad 20 (baremo UN): perfecto P90, alto P50, medio P5 (Limite inferior), bajo inferior a P5.
 * Con --edad 9: perfecto P90, alto P90, medio P70 (36, valor corregido de la tabla), bajo inferior a P5.
 */
public final class Simular {

    /** Protocolo -> ultimo item respondido con la clave (el resto se responde con la opcion 1). */
    static final Map<String, Integer> PROTOCOLS = protocols();

    private static final String USAGE = """
            Uso (desde la raiz del repositorio, con la version publicada):
              javac -d /tmp/weill docs/instrumentos/weill/src/*.java
              WEILL_API_USER=... WEILL_API_PASSWORD=... java -cp /tmp/weill Simular \\
                  --version-id <id> --participante <uuid> [--participante <uuid> ...] --edad <edad>

            Opciones:
              --api URL            backend (por defecto $WEILL_API_URL o http://localhost:8080)
              --version-id ID      id de la version publicada
              --participante UUID  repetible; si hay uno solo se reutiliza (una sesion por protocolo)
              --edad N             edad del participante al aplicar, para verificar el baremo
              --protocolo NOMBRE   repetible: perfecto, alto, medio, bajo (por defecto todos)
              --baremos CSV        tabla fuente (por defecto %s)
            """.formatted(Cargar.DEFAULT_BAREMOS);

    private Simular() {
    }

    private static Map<String, Integer> protocols() {
        Map<String, Integer> map = new LinkedHashMap<>();
        map.put("perfecto", 60);
        map.put("alto", 52);
        map.put("medio", 36);
        map.put("bajo", 0);
        return Collections.unmodifiableMap(map);
    }

    /** Opcion elegida: la clave hasta el corte del protocolo, la opcion 1 despues (1 nunca es clave). */
    static int choose(String protocol, int itemNumber) {
        return itemNumber <= PROTOCOLS.get(protocol) ? WeillCatalogo.keyFor(itemNumber) : 1;
    }

    /** Calculo independiente de la estrategia: un punto por item cuya opcion elegida es la clave. */
    static int expectedRaw(String protocol) {
        int raw = 0;
        for (int n = 1; n <= WeillCatalogo.ITEM_COUNT; n++) {
            if (choose(protocol, n) == WeillCatalogo.keyFor(n)) {
                raw++;
            }
        }
        return raw;
    }

    /** Rango esperado segun la edad; nulo si no hay edad o ningun baremo aplica (menor de 7 anos). */
    static WeillCatalogo.Range expectedNorm(Map<String, List<WeillCatalogo.Range>> norms, Integer age, int raw) {
        if (age == null) {
            return null;
        }
        return WeillCatalogo.groupForAge(age)
                .map(group -> WeillCatalogo.rangeFor(norms.get(group.source()), raw))
                .orElse(null);
    }

    public static void main(String[] args) {
        System.exit(run(args));
    }

    static int run(String[] args) {
        String api = Cargar.envOr("WEILL_API_URL", "http://localhost:8080");
        Long versionId = null;
        List<String> participants = new ArrayList<>();
        Integer age = null;
        List<String> selected = new ArrayList<>();
        Path baremos = Path.of(Cargar.DEFAULT_BAREMOS);
        try {
            for (int i = 0; i < args.length; i++) {
                switch (args[i]) {
                    case "--api" -> api = Cargar.value(args, ++i);
                    case "--version-id" -> versionId = Long.parseLong(Cargar.value(args, ++i));
                    case "--participante" -> participants.add(Cargar.value(args, ++i));
                    case "--edad" -> age = Integer.parseInt(Cargar.value(args, ++i));
                    case "--protocolo" -> {
                        String protocol = Cargar.value(args, ++i);
                        if (!PROTOCOLS.containsKey(protocol)) {
                            throw new IllegalArgumentException("Protocolo desconocido: " + protocol
                                    + " (opciones: " + String.join(", ", PROTOCOLS.keySet()) + ")");
                        }
                        selected.add(protocol);
                    }
                    case "--baremos" -> baremos = Path.of(Cargar.value(args, ++i));
                    case "-h", "--help" -> {
                        System.out.print(USAGE);
                        return 0;
                    }
                    default -> throw new IllegalArgumentException("Opcion desconocida: " + args[i]);
                }
            }
            if (versionId == null || participants.isEmpty()) {
                throw new IllegalArgumentException("--version-id y --participante son obligatorios");
            }
        } catch (IllegalArgumentException e) {
            System.err.println(e.getMessage());
            System.err.print(USAGE);
            return 2;
        }

        String username = System.getenv("WEILL_API_USER");
        String password = System.getenv("WEILL_API_PASSWORD");
        if (username == null || username.isBlank() || password == null || password.isBlank()) {
            System.err.println("Define WEILL_API_USER y WEILL_API_PASSWORD");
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
        for (Map.Entry<String, Integer> protocol : PROTOCOLS.entrySet()) {
            if (expectedRaw(protocol.getKey()) != protocol.getValue()) {
                System.err.println("Protocolo " + protocol.getKey() + ": el calculo a mano da "
                        + expectedRaw(protocol.getKey()) + " y se esperaba " + protocol.getValue());
                return 1;
            }
        }

        List<String> protocols = selected.isEmpty() ? List.copyOf(PROTOCOLS.keySet()) : selected;
        ApiClient client = new ApiClient(api);
        boolean allOk = true;
        try {
            client.login(username, password);
            for (int index = 0; index < protocols.size(); index++) {
                String participant = participants.get(index % participants.size());
                allOk &= runProtocol(client, versionId, participant, protocols.get(index), norms, age);
            }
        } catch (ApiClient.ApiException e) {
            System.err.println("Error de la API: " + e.getMessage());
            return 1;
        }
        return allOk ? 0 : 1;
    }

    static boolean runProtocol(ApiClient client, long versionId, String participant, String protocol,
            Map<String, List<WeillCatalogo.Range>> norms, Integer age) {
        long subtestId = ApiClient.id(ApiClient.asList(
                client.call("GET", "/test-versions/" + versionId + "/subtests")).get(0));
        LocalDateTime now = LocalDateTime.now();
        String stamp = now.format(DateTimeFormatter.ofPattern("HHmmssSSSS"));
        long sessionId = ApiClient.id(client.call("POST", "/sesiones", Json.obj(
                "versionTestId", versionId,
                "code", "WEI-" + protocol.substring(0, 3).toUpperCase() + "-" + stamp,
                "name", "Weill protocolo " + protocol,
                "scheduledStart", now.truncatedTo(ChronoUnit.SECONDS).toString())));
        client.call("PUT", "/sesiones/" + sessionId + "/subtests?mode=replace",
                List.of(Json.obj("subtestId", subtestId, "order", 1)));
        client.call("POST", "/sesiones/" + sessionId + "/activar");
        Map<String, Object> assignment = ApiClient.asMap(client.call("POST", "/sesiones/" + sessionId
                + "/asignaciones", Json.obj("participantId", participant)));
        long assignmentId = ApiClient.id(assignment, "assignmentId");

        ApiClient participantApi = new ApiClient(client.baseUrl());
        Map<String, Object> access = ApiClient.asMap(participantApi.call("POST", "/acceso-participante/validar",
                Json.obj("assignmentId", assignmentId, "token", assignment.get("rawToken"))));
        participantApi.token((String) ApiClient.field(access, "token", "accessToken"));
        long attemptId = ApiClient.id(participantApi.call("POST", "/evaluacion-participante/iniciar",
                Json.obj("assignmentId", assignmentId)));
        String attemptPath = "/intentos/" + attemptId;
        participantApi.call("POST", attemptPath + "/subtests/" + subtestId + "/iniciar");
        Object payload = participantApi.call("GET", attemptPath + "/subtests/" + subtestId + "/items");
        List<Object> items = payload instanceof Map<?, ?> page
                ? ApiClient.asList(ApiClient.asMap(page).get("items"))
                : ApiClient.asList(payload);

        Map<String, Map<String, Object>> byCode = new LinkedHashMap<>();
        for (Object item : items) {
            Map<String, Object> map = ApiClient.asMap(item);
            byCode.put((String) map.get("code"), map);
        }
        for (int n = 1; n <= WeillCatalogo.ITEM_COUNT; n++) {
            Map<String, Object> item = byCode.get(String.format("W-%02d", n));
            if (item == null) {
                throw new ApiClient.ApiException("El intento no trae el item W-" + String.format("%02d", n));
            }
            String chosen = String.valueOf(choose(protocol, n));
            Object option = ApiClient.asList(item.get("options")).stream()
                    .filter(o -> chosen.equals(ApiClient.asMap(o).get("code")))
                    .findFirst()
                    .orElseThrow(() -> new ApiClient.ApiException("El item no trae la opcion " + chosen));
            long itemId = ApiClient.id(item, "itemId");
            participantApi.call("PUT", attemptPath + "/items/" + itemId + "/respuesta", Json.obj(
                    "itemId", itemId,
                    "selectedOptionIds", List.of(ApiClient.id(option, "optionId")),
                    "timeUsedSeconds", 1));
        }
        participantApi.call("POST", attemptPath + "/subtests/" + subtestId + "/finalizar",
                Json.obj("timeSeconds", 60));
        participantApi.call("POST", attemptPath + "/finalizar", Json.obj("timeSeconds", 60));

        client.call("POST", "/attempts/" + attemptId + "/score");
        Map<String, Object> result = ApiClient.asMap(client.call("GET", "/attempts/" + attemptId
                + "/detailed-result"));
        return compare(protocol, attemptId, result, norms, age);
    }

    static boolean compare(String protocol, long attemptId, Map<String, Object> result,
            Map<String, List<WeillCatalogo.Range>> norms, Integer age) {
        int raw = expectedRaw(protocol);
        BigDecimal total = decimal(result.get("totalScore"));
        Object dimensions = result.get("dimensions");
        Map<String, Object> dimension = dimensions instanceof List<?> list && !list.isEmpty()
                ? ApiClient.asMap(list.get(0))
                : Map.of();
        BigDecimal direct = decimal(dimension.get("directScore"));
        boolean ok = sameNumber(total, raw) && sameNumber(direct, raw);
        StringBuilder line = new StringBuilder("total sistema=" + total + " escala=" + direct + " esperado=" + raw);
        if (age != null) {
            WeillCatalogo.Range norm = expectedNorm(norms, age, raw);
            Integer expectedPercentile = norm == null ? null : norm.percentile();
            String expectedCategory = norm == null ? null : norm.category();
            BigDecimal percentile = decimal(dimension.get("percentile"));
            Object category = dimension.get("category");
            boolean normOk = (expectedPercentile == null ? percentile == null : sameNumber(percentile,
                    expectedPercentile)) && Objects.equals(category, expectedCategory);
            ok = ok && normOk;
            line.append(" | percentil sistema=").append(percentile).append(" esperado=").append(expectedPercentile)
                    .append(" | categoria sistema='").append(category).append("' esperado='")
                    .append(expectedCategory).append("'");
        }
        System.out.printf("[%s] %-8s intento %d  %s%n", ok ? "OK " : "DIF", protocol, attemptId, line);
        return ok;
    }

    private static BigDecimal decimal(Object value) {
        if (value == null) {
            return null;
        }
        return value instanceof BigDecimal number ? number : new BigDecimal(value.toString());
    }

    private static boolean sameNumber(BigDecimal actual, int expected) {
        return actual != null && actual.compareTo(BigDecimal.valueOf(expected)) == 0;
    }
}
