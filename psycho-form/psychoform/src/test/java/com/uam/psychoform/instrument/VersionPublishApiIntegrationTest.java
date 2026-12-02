package com.uam.psychoform.instrument;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.uam.psychoform.PsychoformApplication;
import com.uam.psychoform.security.service.JwtService;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Publicar por la API ({@code POST /test-versions/{id}/publish}) contra PostgreSQL. Los UPDATE masivos de reglas y
 * baremos limpian el contexto de persistencia; antes la validacion posterior leia la estrategia desconectada y
 * respondia 500. No es transaccional: cada peticion confirma de verdad y todo se borra al final.
 */
@SpringBootTest(classes = PsychoformApplication.class)
@AutoConfigureMockMvc
class VersionPublishApiIntegrationTest {
    @Autowired
    MockMvc mvc;

    @Autowired
    JwtService jwt;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    PlatformTransactionManager transactionManager;

    private UUID userId;
    private long testId;
    private String token;

    @BeforeEach
    void setUp() {
        userId = InstrumentVersionFixture.createUser(jdbc, "pub");
        testId = InstrumentVersionFixture.createTest(jdbc, "PUB");
        token = "Bearer " + jwt.emitir(userId, "usuario-pub", Set.of("TEST_PUBLICAR"), Set.of("ROL_PRUEBA"));
    }

    @AfterEach
    void tearDown() {
        new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
            // El contenido publicado es inmutable: se devuelve a BORRADOR sin triggers y luego se borra en cascada.
            jdbc.execute("set local session_replication_role = replica");
            jdbc.update("update version_test set estado = 'BORRADOR' where test_id = ?", testId);
            jdbc.update("update regla_calificacion set estado = 'BORRADOR' where version_test_id in "
                    + "(select version_test_id from version_test where test_id = ?)", testId);
            jdbc.update("update baremo set estado = 'BORRADOR' where version_test_id in "
                    + "(select version_test_id from version_test where test_id = ?)", testId);
            jdbc.execute("set local session_replication_role = origin");
            jdbc.update("delete from test where test_id = ?", testId);
            jdbc.update("delete from usuario where usuario_id = ?", userId);
        });
    }

    @Test
    void claveSimpleAprobadaPorLaApiSePublicaPorLaApi() throws Exception {
        long versionId = draftWithKeyedSubtest("1.0", 3);

        mvc.perform(post("/test-versions/{id}/approve", versionId).header("Authorization", token))
                .andExpect(status().isOk());
        mvc.perform(post("/test-versions/{id}/publish", versionId).header("Authorization", token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.estado").value("PUBLICADO"));

        assertThat(versionState(versionId)).isEqualTo("PUBLICADO");
        assertThat(count("select count(*) from version_test where version_test_id = ? and publicado_en is not null",
                versionId)).isEqualTo(1);
        assertThat(count("select count(*) from regla_calificacion where version_test_id = ? and activa "
                + "and estado <> 'PUBLICADO'", versionId)).isZero();
        assertThat(count("select count(*) from regla_calificacion where version_test_id = ? and estado = 'PUBLICADO' "
                + "and aprobado_por = ?", versionId, userId)).isEqualTo(1);
    }

    @Test
    void matrizDimensionalAprobadaPorLaApiSePublicaPorLaApi() throws Exception {
        long versionId = draftWithMatrix("1.0");

        mvc.perform(post("/test-versions/{id}/approve", versionId).header("Authorization", token))
                .andExpect(status().isOk());
        mvc.perform(post("/test-versions/{id}/publish", versionId).header("Authorization", token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.estado").value("PUBLICADO"));

        assertThat(versionState(versionId)).isEqualTo("PUBLICADO");
        assertThat(count("select count(*) from regla_calificacion where version_test_id = ? and estado = 'PUBLICADO'",
                versionId)).isEqualTo(1);
    }

    @Test
    void siLaValidacionFallaAlPublicarNoQuedaNadaPublicadoAMedias() throws Exception {
        // Aprobada por SQL con un item sin clave: la validacion de CLAVE_SIMPLE falla despues de promover reglas y
        // baremos, y todo debe revertirse.
        long versionId = draftWithKeyedSubtest("1.0", 2);
        long subtestId = jdbc.queryForObject("select subtest_id from subtest where version_test_id = ?", Long.class,
                versionId);
        jdbc.update("delete from clave_respuesta where item_id = (select item_id from item where subtest_id = ? "
                + "and codigo_item = 'X2')", subtestId);
        long dimensionId = jdbc.queryForObject("insert into dimension_resultado (version_test_id, subtest_id, "
                + "codigo_dimension, nombre_dimension, orden_presentacion, puntaje_minimo, puntaje_maximo) "
                + "values (?, ?, 'D1', 'Dimension 1', 1, 0, 10) returning dimension_resultado_id", Long.class,
                versionId, subtestId);
        jdbc.update("insert into baremo (version_test_id, dimension_resultado_id, codigo_baremo, nombre) "
                + "values (?, ?, 'B1', 'Baremo 1')", versionId, dimensionId);
        jdbc.update("update version_test set estado = 'APROBADO', aprobado_por = ?, aprobado_en = now() "
                + "where version_test_id = ?", userId, versionId);

        mvc.perform(post("/test-versions/{id}/publish", versionId).header("Authorization", token))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.error.message").value(org.hamcrest.Matchers.containsString("X2")));

        assertThat(versionState(versionId)).isEqualTo("APROBADO");
        assertThat(count("select count(*) from version_test where version_test_id = ? and publicado_en is not null",
                versionId)).isZero();
        assertThat(count("select count(*) from regla_calificacion where version_test_id = ? and estado = 'PUBLICADO'",
                versionId)).isZero();
        assertThat(count("select count(*) from baremo where version_test_id = ? and estado = 'PUBLICADO'", versionId))
                .isZero();
    }

    private long draftWithKeyedSubtest(String number, int items) {
        return new TransactionTemplate(transactionManager).execute(status -> {
            long id = createDraft(number, "CLAVE_SIMPLE");
            InstrumentVersionFixture.addSubtest(jdbc, id, "S1", 1, items);
            return id;
        });
    }

    /** Dos items A/B/NIN: A y B suman a escalas distintas y NIN no tiene fila (cero implicito, como Thurstone). */
    private long draftWithMatrix(String number) {
        return new TransactionTemplate(transactionManager).execute(status -> {
            long id = createDraft(number, "MATRIZ_DIMENSIONAL");
            long strategy = strategyId("MATRIZ_DIMENSIONAL");
            long subtestId = jdbc.queryForObject("insert into subtest (version_test_id, estrategia_calificacion_id, "
                    + "codigo_subtest, nombre_subtest, numero_orden, es_obligatorio) values (?, ?, 'INT', 'Intereses', "
                    + "1, true) returning subtest_id", Long.class, id, strategy);
            long ruleId = jdbc.queryForObject("insert into regla_calificacion (version_test_id, subtest_id, "
                    + "estrategia_calificacion_id, tipo_regla, prioridad) values (?, ?, ?, 'OPCION_DIMENSION', 1) "
                    + "returning regla_calificacion_id", Long.class, id, subtestId, strategy);
            long dimA = dimension(id, "CF", 1);
            long dimB = dimension(id, "A", 2);
            for (int n = 1; n <= 2; n++) {
                long itemId = jdbc.queryForObject("insert into item (subtest_id, codigo_item, tipo_item, "
                        + "tipo_respuesta, enunciado, numero_orden, puntaje_base, es_obligatorio) values (?, ?, "
                        + "'SOLO_TEXTO'::tipo_item, 'OPCION_UNICA'::tipo_respuesta, 'Par', ?, 1, true) "
                        + "returning item_id", Long.class, subtestId, "P-" + n, n);
                long a = option(itemId, "A", 1);
                long b = option(itemId, "B", 2);
                option(itemId, "NIN", 3);
                matrixRow(ruleId, a, dimA);
                matrixRow(ruleId, b, dimB);
            }
            return id;
        });
    }

    private long createDraft(String number, String strategyCode) {
        return jdbc.queryForObject("insert into version_test (test_id, numero_version, estado, "
                + "estrategia_calificacion_id) values (?, ?, 'BORRADOR', ?) returning version_test_id", Long.class,
                testId, number, strategyId(strategyCode));
    }

    private long strategyId(String code) {
        return jdbc.queryForObject("select estrategia_calificacion_id from estrategia_calificacion where codigo = ?",
                Long.class, code);
    }

    private long dimension(long versionId, String code, int order) {
        return jdbc.queryForObject("insert into dimension_resultado (version_test_id, codigo_dimension, "
                + "nombre_dimension, orden_presentacion, puntaje_minimo, puntaje_maximo) values (?, ?, ?, ?, 0, 20) "
                + "returning dimension_resultado_id", Long.class, versionId, code, "Escala " + code, order);
    }

    private long option(long itemId, String code, int order) {
        return jdbc.queryForObject("insert into opcion_item (item_id, codigo_opcion, texto_opcion, numero_orden) "
                + "values (?, ?, ?, ?) returning opcion_id", Long.class, itemId, code, "Opcion " + code, order);
    }

    private void matrixRow(long ruleId, long optionId, long dimensionId) {
        jdbc.update("insert into opcion_puntaje_dimension (regla_calificacion_id, opcion_id, dimension_resultado_id, "
                + "puntaje, peso) values (?, ?, ?, 1, 1)", ruleId, optionId, dimensionId);
    }

    private String versionState(long versionId) {
        return jdbc.queryForObject("select estado::text from version_test where version_test_id = ?", String.class,
                versionId);
    }

    private long count(String sql, Object... args) {
        return jdbc.queryForObject(sql, Long.class, args);
    }
}
