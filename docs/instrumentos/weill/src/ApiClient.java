import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.math.BigDecimal;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Cliente de la API del backend con {@link HttpClient} de la biblioteca estandar.
 * Desenvuelve el sobre {@code {success, data, error}} y lanza {@link ApiException} ante cualquier error.
 */
final class ApiClient {

    /** Error de la API o de red, con el metodo, la ruta y la respuesta del servidor. */
    static final class ApiException extends RuntimeException {
        private static final long serialVersionUID = 1L;

        ApiException(String message) {
            super(message);
        }
    }

    private static final Duration TIMEOUT = Duration.ofSeconds(120);

    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    private final String baseUrl;
    private String token;

    ApiClient(String baseUrl) {
        this.baseUrl = baseUrl.endsWith("/") ? baseUrl.substring(0, baseUrl.length() - 1) : baseUrl;
    }

    String baseUrl() {
        return baseUrl;
    }

    void token(String token) {
        this.token = token;
    }

    /** Llamada JSON. {@code body} nulo envia la peticion sin cuerpo. Devuelve {@code data} del sobre. */
    Object call(String method, String path, Object body) {
        HttpRequest.Builder request = newRequest(path);
        if (body == null) {
            request.method(method, HttpRequest.BodyPublishers.noBody());
        } else {
            request.header("Content-Type", "application/json");
            request.method(method, HttpRequest.BodyPublishers.ofString(Json.write(body), StandardCharsets.UTF_8));
        }
        return send(request.build(), method + " " + path);
    }

    Object call(String method, String path) {
        return call(method, path, null);
    }

    /** POST multipart con el campo {@code file} (PNG). Reintenta una vez con la misma Idempotency-Key. */
    Object upload(String path, Path file, Map<String, String> fields, String idempotencyKey) {
        String boundary = "weill-" + UUID.randomUUID().toString().replace("-", "");
        byte[] body;
        try {
            body = multipart(boundary, file, fields);
        } catch (IOException e) {
            throw new ApiException("No se pudo leer " + file + ": " + e.getMessage());
        }
        String label = "POST " + path + " (" + file.getFileName() + ")";
        for (int attempt = 1; ; attempt++) {
            HttpRequest request = newRequest(path)
                    .header("Content-Type", "multipart/form-data; boundary=" + boundary)
                    .header("Idempotency-Key", idempotencyKey)
                    .POST(HttpRequest.BodyPublishers.ofByteArray(body))
                    .build();
            try {
                return send(request, label);
            } catch (ApiException e) {
                if (attempt == 2) {
                    throw e;
                }
                sleep(2000);
            }
        }
    }

    void login(String username, String password) {
        Object data = call("POST", "/auth/login", Json.obj("username", username, "password", password));
        Object found = data instanceof Map<?, ?> map ? field(asMap(map), "accessToken", "token", "jwt") : null;
        if (!(found instanceof String value) || value.isBlank()) {
            throw new ApiException("El login no devolvio un token");
        }
        this.token = value;
    }

    private HttpRequest.Builder newRequest(String path) {
        HttpRequest.Builder request = HttpRequest.newBuilder(URI.create(baseUrl + path))
                .timeout(TIMEOUT)
                .header("Accept", "application/json");
        if (token != null) {
            request.header("Authorization", "Bearer " + token);
        }
        return request;
    }

    private Object send(HttpRequest request, String label) {
        HttpResponse<String> response;
        try {
            response = http.send(request, HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
        } catch (IOException e) {
            throw new ApiException(label + " -> error de red: " + e.getMessage());
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new ApiException(label + " -> interrumpido");
        }
        if (response.statusCode() >= 400) {
            throw new ApiException(label + " -> " + response.statusCode() + ": " + response.body());
        }
        String text = response.body();
        Object payload = text == null || text.isBlank() ? Map.of() : Json.parse(text);
        if (payload instanceof Map<?, ?> map) {
            if (Boolean.FALSE.equals(map.get("success"))) {
                throw new ApiException(label + " -> " + Json.write(map.get("error")));
            }
            if (map.containsKey("data")) {
                return map.get("data");
            }
        }
        return payload;
    }

    private static byte[] multipart(String boundary, Path file, Map<String, String> fields) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        for (Map.Entry<String, String> field : fields.entrySet()) {
            out.write(("--" + boundary + "\r\nContent-Disposition: form-data; name=\"" + field.getKey()
                    + "\"\r\n\r\n" + field.getValue() + "\r\n").getBytes(StandardCharsets.UTF_8));
        }
        out.write(("--" + boundary + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\""
                + file.getFileName() + "\"\r\nContent-Type: image/png\r\n\r\n").getBytes(StandardCharsets.UTF_8));
        out.write(Files.readAllBytes(file));
        out.write(("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8));
        return out.toByteArray();
    }

    private static void sleep(long millis) {
        try {
            Thread.sleep(millis);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    // ------------------------------------------------------------------ lectura de respuestas

    @SuppressWarnings("unchecked")
    static Map<String, Object> asMap(Object value) {
        if (value instanceof Map<?, ?> map) {
            return (Map<String, Object>) map;
        }
        throw new ApiException("Se esperaba un objeto JSON y llego: " + Json.write(value));
    }

    @SuppressWarnings("unchecked")
    static List<Object> asList(Object value) {
        if (value instanceof List<?> list) {
            return (List<Object>) list;
        }
        throw new ApiException("Se esperaba una lista JSON y llego: " + Json.write(value));
    }

    /** La API proyecta entidades con nombres en espanol (codigo) y DTOs con nombres en ingles (code). */
    static Object field(Map<String, Object> record, String... names) {
        for (String name : names) {
            if (record.get(name) != null) {
                return record.get(name);
            }
        }
        return null;
    }

    static long id(Object record, String name) {
        Object value = asMap(record).get(name);
        if (value instanceof BigDecimal number) {
            return number.longValueExact();
        }
        if (value instanceof String text) {
            return Long.parseLong(text);
        }
        throw new ApiException("Falta el campo numerico '" + name + "' en " + Json.write(record));
    }

    static long id(Object record) {
        return id(record, "id");
    }
}
