package com.uam.psychoform.assessment;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.datatype.jsr310.JavaTimeModule;
import com.uam.psychoform.PsychoformApplication;
import com.uam.psychoform.assessment.dto.UpdateSessionRequest;
import com.uam.psychoform.security.service.JwtService;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@SpringBootTest(classes = PsychoformApplication.class)
@AutoConfigureMockMvc
class SessionUpdateIntegrationTest {
    private static final ObjectMapper JSON = new ObjectMapper().registerModule(new JavaTimeModule())
            .disable(com.fasterxml.jackson.databind.SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);
    private static final LocalDateTime START = LocalDateTime.of(2027, 3, 10, 8, 0);

    @Autowired
    private MockMvc mvc;

    @Autowired
    private JwtService jwt;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private PlatformTransactionManager txManager;

    private final List<Long> sessionIds = new ArrayList<>();
    private final List<Long> versionIds = new ArrayList<>();
    private final List<Long> testIds = new ArrayList<>();
    private final List<UUID> userIds = new ArrayList<>();

    @AfterEach
    void cleanup() {
        new TransactionTemplate(txManager).executeWithoutResult(status -> {
            jdbc.execute("set local session_replication_role = replica");
            sessionIds.forEach(id -> jdbc.update("delete from sesion_aplicacion where sesion_aplicacion_id = ?", id));
            versionIds.forEach(id -> jdbc.update("delete from subtest where version_test_id = ?", id));
            versionIds.forEach(id -> jdbc.update("delete from version_test where version_test_id = ?", id));
            testIds.forEach(id -> jdbc.update("delete from test where test_id = ?", id));
            userIds.forEach(id -> jdbc.update("delete from usuario where usuario_id = ?", id));
        });
    }

    @Test
    void updateSucceedsInEditableStatesKeepsStatusVersionAndRealDates() throws Exception {
        for (String estado : List.of("PROGRAMADA", "ABIERTA", "PAUSADA")) {
            Seed seed = seed();
            long id = insertSession(seed, estado, true);
            String code = "UPD-" + suffix();

            putJson(id, "SESION_CREAR", new UpdateSessionRequest("  " + code + " ", "  Sesión editada ", "  Descripción nueva ",
                    START.plusDays(1), START.plusDays(1).plusHours(2), "  Aula 5 "))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.success").value(true))
                    .andExpect(jsonPath("$.data.id").value(id))
                    .andExpect(jsonPath("$.data.codigoSesion").value(code))
                    .andExpect(jsonPath("$.data.nombreSesion").value("Sesión editada"))
                    .andExpect(jsonPath("$.data.descripcion").value("Descripción nueva"))
                    .andExpect(jsonPath("$.data.ubicacion").value("Aula 5"))
                    .andExpect(jsonPath("$.data.estado").value(estado))
                    .andExpect(jsonPath("$.data.versionTestId").value(seed.versionId()));

            Map<String, Object> row = jdbc.queryForMap(
                    "select codigo_sesion, nombre_sesion, descripcion, ubicacion, inicio_programado, fin_programado, "
                            + "estado::text as estado, version_test_id, inicio_real from sesion_aplicacion "
                            + "where sesion_aplicacion_id = ?", id);
            assertThat(row.get("codigo_sesion")).isEqualTo(code);
            assertThat(row.get("nombre_sesion")).isEqualTo("Sesión editada");
            assertThat(row.get("descripcion")).isEqualTo("Descripción nueva");
            assertThat(row.get("ubicacion")).isEqualTo("Aula 5");
            assertThat(((java.sql.Timestamp) row.get("inicio_programado")).toLocalDateTime()).isEqualTo(START.plusDays(1));
            assertThat(((java.sql.Timestamp) row.get("fin_programado")).toLocalDateTime())
                    .isEqualTo(START.plusDays(1).plusHours(2));
            assertThat(row.get("estado")).isEqualTo(estado);
            assertThat(((Number) row.get("version_test_id")).longValue()).isEqualTo(seed.versionId());
            assertThat(row.get("inicio_real")).isNotNull();
        }
    }

    @Test
    void blankOptionalFieldsBecomeNullAndSameCodeIsAccepted() throws Exception {
        Seed seed = seed();
        long id = insertSession(seed, "PROGRAMADA", false);
        String code = jdbc.queryForObject("select codigo_sesion from sesion_aplicacion where sesion_aplicacion_id = ?",
                String.class, id);

        putJson(id, "SESION_CREAR", new UpdateSessionRequest(code, "Nombre", "   ", START, null, "  "))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.descripcion").isEmpty())
                .andExpect(jsonPath("$.data.ubicacion").isEmpty())
                .andExpect(jsonPath("$.data.finProgramado").isEmpty());

        Map<String, Object> row = jdbc.queryForMap(
                "select descripcion, ubicacion, fin_programado from sesion_aplicacion where sesion_aplicacion_id = ?", id);
        assertThat(row.get("descripcion")).isNull();
        assertThat(row.get("ubicacion")).isNull();
        assertThat(row.get("fin_programado")).isNull();
    }

    @Test
    void closedOrCancelledSessionReturns409() throws Exception {
        for (String estado : List.of("CERRADA", "CANCELADA")) {
            Seed seed = seed();
            long id = insertSession(seed, estado, false);

            putJson(id, "SESION_CREAR", new UpdateSessionRequest("NUEVO-" + suffix(), "Nombre", null, START, null, null))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.error.code").value("CONFLICT"))
                    .andExpect(jsonPath("$.error.message").value("No se puede editar una sesión en estado " + estado));

            assertThat(jdbc.queryForObject("select nombre_sesion from sesion_aplicacion where sesion_aplicacion_id = ?",
                    String.class, id)).isEqualTo("Sesion original");
        }
    }

    @Test
    void endNotAfterStartReturns400() throws Exception {
        Seed seed = seed();
        long id = insertSession(seed, "PROGRAMADA", false);

        putJson(id, "SESION_CREAR", new UpdateSessionRequest("E-" + suffix(), "Nombre", null, START, START, null))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("BAD_REQUEST"))
                .andExpect(jsonPath("$.error.message").value("La fecha de fin debe ser posterior a la de inicio"));
        putJson(id, "SESION_CREAR", new UpdateSessionRequest("E-" + suffix(), "Nombre", null, START, START.minusMinutes(5), null))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("BAD_REQUEST"));
    }

    @Test
    void missingSessionReturns404() throws Exception {
        putJson(987654321L, "SESION_CREAR", new UpdateSessionRequest("M-" + suffix(), "Nombre", null, START, null, null))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error.code").value("NOT_FOUND"));
    }

    @Test
    void duplicateCodeReturns409() throws Exception {
        Seed seed = seed();
        long id = insertSession(seed, "PROGRAMADA", false);
        long otherId = insertSession(seed, "PROGRAMADA", false);
        String otherCode = jdbc.queryForObject("select codigo_sesion from sesion_aplicacion where sesion_aplicacion_id = ?",
                String.class, otherId);

        putJson(id, "SESION_CREAR", new UpdateSessionRequest(otherCode, "Nombre", null, START, null, null))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.error.code").value("CONFLICT"))
                .andExpect(jsonPath("$.error.message").value("Ya existe una sesión con el código " + otherCode));
    }

    @Test
    void invalidBodyReturns400() throws Exception {
        Seed seed = seed();
        long id = insertSession(seed, "PROGRAMADA", false);

        putJson(id, "SESION_CREAR", new UpdateSessionRequest(" ", "Nombre", null, START, null, null))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"));
        putJson(id, "SESION_CREAR", new UpdateSessionRequest("C-" + suffix(), "", null, START, null, null))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"));
        putJson(id, "SESION_CREAR", new UpdateSessionRequest("C-" + suffix(), "Nombre", null, null, null, null))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"));
        putJson(id, "SESION_CREAR", new UpdateSessionRequest("C-" + suffix(), "Nombre", null, START, null, "x".repeat(151)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"));
    }

    @Test
    void withoutPermissionReturns403AndUnauthenticatedReturns401() throws Exception {
        Seed seed = seed();
        long id = insertSession(seed, "PROGRAMADA", false);
        var body = new UpdateSessionRequest("P-" + suffix(), "Nombre", null, START, null, null);

        mvc.perform(put("/sesiones/{id}", id).contentType(MediaType.APPLICATION_JSON)
                .content(JSON.writeValueAsString(body)))
                .andExpect(status().isUnauthorized());
        putJson(id, "SESION_LEER", body)
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.error.code").value("FORBIDDEN"));
        putJson(id, "SESION_APLICAR", body).andExpect(status().isForbidden());
    }

    @Test
    void putSubtestsRouteIsStillIndependent() throws Exception {
        Seed seed = seed();
        long id = insertSession(seed, "PROGRAMADA", false);
        mvc.perform(put("/sesiones/{id}/subtests", id)
                .header("Authorization", bearer("SESION_CREAR"))
                .contentType(MediaType.APPLICATION_JSON)
                .content("[]"))
                .andExpect(status().isOk());
    }

    private record Seed(long testId, long versionId, UUID userId) {
    }

    private Seed seed() {
        return new TransactionTemplate(txManager).execute(status -> {
            String s = suffix();
            UUID userId = jdbc.queryForObject(
                    "insert into usuario (nombre_usuario, correo, hash_contrasena, nombre_completo) "
                            + "values (?, ?, 'hash', 'Test User') returning usuario_id",
                    UUID.class, "su-" + s, "su-" + s + "@test.local");
            userIds.add(userId);
            long estrategiaId = jdbc.queryForObject(
                    "select estrategia_calificacion_id from estrategia_calificacion where codigo = 'CLAVE_SIMPLE'",
                    Long.class);
            long testId = jdbc.queryForObject(
                    "insert into test (codigo_test, nombre_test) values (?, ?) returning test_id", Long.class,
                    "TU-" + s, "Test " + s);
            testIds.add(testId);
            long versionId = jdbc.queryForObject(
                    "insert into version_test (test_id, estrategia_calificacion_id, numero_version, estado) "
                            + "values (?, ?, '1.0', 'BORRADOR') returning version_test_id",
                    Long.class, testId, estrategiaId);
            versionIds.add(versionId);
            jdbc.update(
                    "insert into subtest (version_test_id, codigo_subtest, nombre_subtest, numero_orden, "
                            + "tiempo_limite_segundos) values (?, 'SUB-1', 'Subtest Uno', 1, 180)",
                    versionId);
            jdbc.update(
                    "update version_test set estado = 'PUBLICADO', aprobado_por = ?, aprobado_en = now(), "
                            + "publicado_en = now() where version_test_id = ?",
                    userId, versionId);
            return new Seed(testId, versionId, userId);
        });
    }

    private long insertSession(Seed seed, String estado, boolean withRealStart) {
        String s = suffix();
        long id = jdbc.queryForObject(
                "insert into sesion_aplicacion (version_test_id, codigo_sesion, nombre_sesion, inicio_programado, "
                        + "inicio_real, estado, creado_por) values (?, ?, 'Sesion original', ?, ?, "
                        + "?::estado_sesion_aplicacion, ?) returning sesion_aplicacion_id",
                Long.class, seed.versionId(), "SU-" + s, START, withRealStart ? START : null, estado, seed.userId());
        sessionIds.add(id);
        return id;
    }

    private ResultActions putJson(long id, String permission, Object body) throws Exception {
        return mvc.perform(put("/sesiones/{id}", id)
                .header("Authorization", bearer(permission))
                .contentType(MediaType.APPLICATION_JSON)
                .content(JSON.writeValueAsString(body)));
    }

    private String bearer(String permission) {
        return "Bearer " + jwt.emitir(UUID.randomUUID(), "usuario", Set.of(permission), Set.of("TEST"));
    }

    private static String suffix() {
        return UUID.randomUUID().toString().substring(0, 8);
    }
}
