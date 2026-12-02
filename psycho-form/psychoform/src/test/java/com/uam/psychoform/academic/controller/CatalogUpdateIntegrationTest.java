package com.uam.psychoform.academic.controller;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.uam.psychoform.PsychoformApplication;
import com.uam.psychoform.academic.dto.AcademicGroupUpdateRequest;
import com.uam.psychoform.academic.dto.CareerUpdateRequest;
import com.uam.psychoform.academic.dto.CohortUpdateRequest;
import com.uam.psychoform.academic.dto.SexUpdateRequest;
import com.uam.psychoform.security.service.JwtService;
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
class CatalogUpdateIntegrationTest {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final short MISSING_ID = 32000;

    @Autowired
    private MockMvc mvc;

    @Autowired
    private JwtService jwt;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private PlatformTransactionManager txManager;

    private final List<Short> sexoIds = new ArrayList<>();
    private final List<Short> carreraIds = new ArrayList<>();
    private final List<Short> cohorteIds = new ArrayList<>();
    private final List<Short> grupoIds = new ArrayList<>();
    private final List<UUID> participanteIds = new ArrayList<>();

    @AfterEach
    void cleanup() {
        new TransactionTemplate(txManager).executeWithoutResult(status -> {
            participanteIds.forEach(id -> jdbc.update("delete from participante where participante_id = ?", id));
            grupoIds.forEach(id -> jdbc.update("delete from grupo_academico where grupo_academico_id = ?", id));
            cohorteIds.forEach(id -> jdbc.update("delete from cohorte where cohorte_id = ?", id));
            carreraIds.forEach(id -> jdbc.update("delete from carrera where carrera_id = ?", id));
            sexoIds.forEach(id -> jdbc.update("delete from catalogo_sexo where sexo_id = ?", id));
        });
    }

    // ---------------------------------------------------------------- sexos

    @Test
    void sexUpdateSucceedsKeepsEstadoAndTrims() throws Exception {
        String suffix = suffix();
        short id = insertSexo("SX-" + suffix, "Sexo " + suffix, "INACTIVO");
        String newCode = "SXN-" + suffix;

        putJson("/catalogos/sexos/{id}", id, "CATALOGO_SEXO_MODIFICAR",
                new SexUpdateRequest("  " + newCode + " ", "  Nombre nuevo "))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data.id").value((int) id))
                .andExpect(jsonPath("$.data.codigo").value(newCode))
                .andExpect(jsonPath("$.data.nombre").value("Nombre nuevo"))
                .andExpect(jsonPath("$.data.estado").value("INACTIVO"));

        var row = jdbc.queryForMap("select codigo, nombre, estado::text as estado from catalogo_sexo where sexo_id = ?", id);
        assertThat(row.get("codigo")).isEqualTo(newCode);
        assertThat(row.get("nombre")).isEqualTo("Nombre nuevo");
        assertThat(row.get("estado")).isEqualTo("INACTIVO");
    }

    @Test
    void sexUpdateKeepingOwnCodeIsAccepted() throws Exception {
        String suffix = suffix();
        short id = insertSexo("SX-" + suffix, "Sexo " + suffix, "ACTIVO");

        putJson("/catalogos/sexos/{id}", id, "CATALOGO_SEXO_MODIFICAR", new SexUpdateRequest("SX-" + suffix, "Otro nombre"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.nombre").value("Otro nombre"));
    }

    @Test
    void sexUpdateMissingReturns404() throws Exception {
        putJson("/catalogos/sexos/{id}", MISSING_ID, "CATALOGO_SEXO_MODIFICAR", new SexUpdateRequest("X-" + suffix(), "N"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error.code").value("NOT_FOUND"));
    }

    @Test
    void sexUpdateDuplicateCodeReturns409AndDoesNotModify() throws Exception {
        String suffix = suffix();
        short id = insertSexo("SX-" + suffix, "Sexo " + suffix, "ACTIVO");
        insertSexo("SY-" + suffix, "Otro " + suffix, "ACTIVO");

        putJson("/catalogos/sexos/{id}", id, "CATALOGO_SEXO_MODIFICAR", new SexUpdateRequest("SY-" + suffix, "Cambiado"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.error.code").value("CONFLICT"))
                .andExpect(jsonPath("$.error.message").value("Ya existe un sexo con el código SY-" + suffix));

        assertThat(jdbc.queryForObject("select nombre from catalogo_sexo where sexo_id = ?", String.class, id))
                .isEqualTo("Sexo " + suffix);
    }

    @Test
    void sexUpdateInvalidBodyReturns400() throws Exception {
        short id = insertSexo("SX-" + suffix(), "Sexo", "ACTIVO");
        putJson("/catalogos/sexos/{id}", id, "CATALOGO_SEXO_MODIFICAR", new SexUpdateRequest("  ", ""))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"));
        putJson("/catalogos/sexos/{id}", id, "CATALOGO_SEXO_MODIFICAR", new SexUpdateRequest("x".repeat(21), "N"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"));
    }

    @Test
    void sexUpdateWithoutPermissionReturns403() throws Exception {
        short id = insertSexo("SX-" + suffix(), "Sexo", "ACTIVO");
        putJson("/catalogos/sexos/{id}", id, "CATALOGO_SEXO_CREAR", new SexUpdateRequest("Z-" + suffix(), "N"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.error.code").value("FORBIDDEN"));
        // MODIFICAR de otro recurso no sirve
        putJson("/catalogos/sexos/{id}", id, "CARRERA_MODIFICAR", new SexUpdateRequest("Z-" + suffix(), "N"))
                .andExpect(status().isForbidden());
    }

    // ------------------------------------------------------------- carreras

    @Test
    void careerUpdateSucceedsKeepsEstado() throws Exception {
        String suffix = suffix();
        short id = insertCarrera("CR-" + suffix, "Carrera " + suffix, "INACTIVO");
        String newCode = "CRN-" + suffix;

        putJson("/catalogos/carreras/{id}", id, "CARRERA_MODIFICAR",
                new CareerUpdateRequest(" " + newCode + " ", " Psicología Clínica "))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data.id").value((int) id))
                .andExpect(jsonPath("$.data.codigoCarrera").value(newCode))
                .andExpect(jsonPath("$.data.nombreCarrera").value("Psicología Clínica"))
                .andExpect(jsonPath("$.data.estado").value("INACTIVO"));

        var row = jdbc.queryForMap(
                "select codigo_carrera, nombre_carrera, estado::text as estado from carrera where carrera_id = ?", id);
        assertThat(row.get("codigo_carrera")).isEqualTo(newCode);
        assertThat(row.get("nombre_carrera")).isEqualTo("Psicología Clínica");
        assertThat(row.get("estado")).isEqualTo("INACTIVO");
    }

    @Test
    void careerUpdateMissingReturns404() throws Exception {
        putJson("/catalogos/carreras/{id}", MISSING_ID, "CARRERA_MODIFICAR", new CareerUpdateRequest("C-" + suffix(), "N"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error.code").value("NOT_FOUND"));
    }

    @Test
    void careerUpdateDuplicateCodeReturns409() throws Exception {
        String suffix = suffix();
        short id = insertCarrera("CR-" + suffix, "Carrera " + suffix, "ACTIVO");
        insertCarrera("CQ-" + suffix, "Otra " + suffix, "ACTIVO");

        putJson("/catalogos/carreras/{id}", id, "CARRERA_MODIFICAR", new CareerUpdateRequest("CQ-" + suffix, "Cambiada"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.error.code").value("CONFLICT"))
                .andExpect(jsonPath("$.error.message").value("Ya existe una carrera con el código CQ-" + suffix));

        assertThat(jdbc.queryForObject("select nombre_carrera from carrera where carrera_id = ?", String.class, id))
                .isEqualTo("Carrera " + suffix);
    }

    @Test
    void careerUpdateInvalidBodyReturns400() throws Exception {
        short id = insertCarrera("CR-" + suffix(), "Carrera", "ACTIVO");
        putJson("/catalogos/carreras/{id}", id, "CARRERA_MODIFICAR", new CareerUpdateRequest("", " "))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"));
        putJson("/catalogos/carreras/{id}", id, "CARRERA_MODIFICAR", new CareerUpdateRequest("c".repeat(31), "N"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"));
    }

    @Test
    void careerUpdateWithoutPermissionReturns403() throws Exception {
        short id = insertCarrera("CR-" + suffix(), "Carrera", "ACTIVO");
        putJson("/catalogos/carreras/{id}", id, "CARRERA_CREAR", new CareerUpdateRequest("Z-" + suffix(), "N"))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.error.code").value("FORBIDDEN"));
    }

    // -------------------------------------------------------------- cohortes

    @Test
    void cohortUpdateSucceedsKeepsEstadoAndBlankPeriodBecomesNull() throws Exception {
        String suffix = suffix();
        short id = insertCohorte("CH-" + suffix, "Cohorte " + suffix, "INACTIVO");
        String newCode = "CHN-" + suffix;

        putJson("/catalogos/cohortes/{id}", id, "COHORTE_MODIFICAR",
                new CohortUpdateRequest(" " + newCode + " ", " Cohorte 2026 ", (short) 2026, "  I Semestre "))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data.id").value((int) id))
                .andExpect(jsonPath("$.data.codigoCohorte").value(newCode))
                .andExpect(jsonPath("$.data.nombreCohorte").value("Cohorte 2026"))
                .andExpect(jsonPath("$.data.anio").value(2026))
                .andExpect(jsonPath("$.data.periodo").value("I Semestre"))
                .andExpect(jsonPath("$.data.estado").value("INACTIVO"));

        putJson("/catalogos/cohortes/{id}", id, "COHORTE_MODIFICAR",
                new CohortUpdateRequest(newCode, "Cohorte 2026", null, "   "))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.anio").isEmpty())
                .andExpect(jsonPath("$.data.periodo").isEmpty());

        var row = jdbc.queryForMap(
                "select codigo_cohorte, anio, periodo, estado::text as estado from cohorte where cohorte_id = ?", id);
        assertThat(row.get("codigo_cohorte")).isEqualTo(newCode);
        assertThat(row.get("anio")).isNull();
        assertThat(row.get("periodo")).isNull();
        assertThat(row.get("estado")).isEqualTo("INACTIVO");
    }

    @Test
    void cohortUpdateMissingReturns404() throws Exception {
        putJson("/catalogos/cohortes/{id}", MISSING_ID, "COHORTE_MODIFICAR",
                new CohortUpdateRequest("C-" + suffix(), "N", null, null))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error.code").value("NOT_FOUND"));
    }

    @Test
    void cohortUpdateDuplicateCodeReturns409() throws Exception {
        String suffix = suffix();
        short id = insertCohorte("CH-" + suffix, "Cohorte " + suffix, "ACTIVO");
        insertCohorte("CQ-" + suffix, "Otra " + suffix, "ACTIVO");

        putJson("/catalogos/cohortes/{id}", id, "COHORTE_MODIFICAR",
                new CohortUpdateRequest("CQ-" + suffix, "Cambiada", null, null))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.error.code").value("CONFLICT"))
                .andExpect(jsonPath("$.error.message").value("Ya existe una cohorte con el código CQ-" + suffix));
    }

    @Test
    void cohortUpdateInvalidBodyReturns400() throws Exception {
        short id = insertCohorte("CH-" + suffix(), "Cohorte", "ACTIVO");
        putJson("/catalogos/cohortes/{id}", id, "COHORTE_MODIFICAR", new CohortUpdateRequest(" ", "", null, null))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"));
        putJson("/catalogos/cohortes/{id}", id, "COHORTE_MODIFICAR",
                new CohortUpdateRequest("C-" + suffix(), "N", (short) 1800, null))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"));
        putJson("/catalogos/cohortes/{id}", id, "COHORTE_MODIFICAR",
                new CohortUpdateRequest("C-" + suffix(), "N", (short) 2101, null))
                .andExpect(status().isBadRequest());
    }

    @Test
    void cohortUpdateWithoutPermissionReturns403() throws Exception {
        short id = insertCohorte("CH-" + suffix(), "Cohorte", "ACTIVO");
        putJson("/catalogos/cohortes/{id}", id, "COHORTE_CREAR",
                new CohortUpdateRequest("Z-" + suffix(), "N", null, null))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.error.code").value("FORBIDDEN"));
    }

    // ------------------------------------------------------ grupos academicos

    @Test
    void groupUpdateSucceedsMovesCareerKeepsEstadoAndMatchesPostFormat() throws Exception {
        String suffix = suffix();
        short carreraA = insertCarrera("CA-" + suffix, "Carrera A", "ACTIVO");
        short carreraB = insertCarrera("CB-" + suffix, "Carrera B", "ACTIVO");
        short id = insertGrupo(carreraA, "GR-" + suffix, "Grupo " + suffix, "INACTIVO");
        String newCode = "GRN-" + suffix;

        putJson("/catalogos/grupos-academicos/{id}", id, "GRUPO_ACADEMICO_MODIFICAR",
                new AcademicGroupUpdateRequest(" " + newCode + " ", " Grupo nuevo ",
                        new AcademicGroupUpdateRequest.CarreraRef(carreraB)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data.id").value((int) id))
                .andExpect(jsonPath("$.data.codigoGrupo").value(newCode))
                .andExpect(jsonPath("$.data.nombreGrupo").value("Grupo nuevo"))
                .andExpect(jsonPath("$.data.carreraId").value((int) carreraB))
                .andExpect(jsonPath("$.data.estado").value("INACTIVO"));

        var row = jdbc.queryForMap(
                "select carrera_id, codigo_grupo, nombre_grupo, estado::text as estado from grupo_academico "
                        + "where grupo_academico_id = ?", id);
        assertThat(((Number) row.get("carrera_id")).shortValue()).isEqualTo(carreraB);
        assertThat(row.get("codigo_grupo")).isEqualTo(newCode);
        assertThat(row.get("nombre_grupo")).isEqualTo("Grupo nuevo");
        assertThat(row.get("estado")).isEqualTo("INACTIVO");

        // El POST existente serializa la misma forma (carreraId) que el PUT.
        String postBody = JSON.writeValueAsString(Map.of("codigoGrupo", "GRP-" + suffix, "nombreGrupo", "Via POST",
                "carrera", Map.of("id", carreraA)));
        String postResponse = mvc.perform(post("/catalogos/grupos-academicos")
                .header("Authorization", bearer("GRUPO_ACADEMICO_CREAR"))
                .contentType(MediaType.APPLICATION_JSON)
                .content(postBody))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.carreraId").value((int) carreraA))
                .andReturn().getResponse().getContentAsString();
        grupoIds.add(JSON.readTree(postResponse).path("data").path("id").shortValue());
    }

    @Test
    void groupUpdateBlankNameBecomesNullAndSameCodeIsAccepted() throws Exception {
        String suffix = suffix();
        short carrera = insertCarrera("CA-" + suffix, "Carrera A", "ACTIVO");
        short id = insertGrupo(carrera, "GR-" + suffix, "Grupo " + suffix, "ACTIVO");

        putJson("/catalogos/grupos-academicos/{id}", id, "GRUPO_ACADEMICO_MODIFICAR",
                new AcademicGroupUpdateRequest("GR-" + suffix, "   ", new AcademicGroupUpdateRequest.CarreraRef(carrera)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.nombreGrupo").isEmpty());

        assertThat(jdbc.queryForObject("select nombre_grupo from grupo_academico where grupo_academico_id = ?",
                String.class, id)).isNull();
    }

    @Test
    void groupUpdateMissingReturns404() throws Exception {
        String suffix = suffix();
        short carrera = insertCarrera("CA-" + suffix, "Carrera A", "ACTIVO");
        putJson("/catalogos/grupos-academicos/{id}", MISSING_ID, "GRUPO_ACADEMICO_MODIFICAR",
                new AcademicGroupUpdateRequest("G-" + suffix, null, new AcademicGroupUpdateRequest.CarreraRef(carrera)))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error.code").value("NOT_FOUND"));
    }

    @Test
    void groupUpdateDuplicateCodeInSameCareerReturns409ButOtherCareerIsAllowed() throws Exception {
        String suffix = suffix();
        short carreraA = insertCarrera("CA-" + suffix, "Carrera A", "ACTIVO");
        short carreraB = insertCarrera("CB-" + suffix, "Carrera B", "ACTIVO");
        short id = insertGrupo(carreraA, "GR-" + suffix, "Grupo " + suffix, "ACTIVO");
        insertGrupo(carreraA, "GQ-" + suffix, "Otro " + suffix, "ACTIVO");
        insertGrupo(carreraB, "GZ-" + suffix, "Zeta " + suffix, "ACTIVO");

        putJson("/catalogos/grupos-academicos/{id}", id, "GRUPO_ACADEMICO_MODIFICAR",
                new AcademicGroupUpdateRequest("GQ-" + suffix, null, new AcademicGroupUpdateRequest.CarreraRef(carreraA)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.error.code").value("CONFLICT"));

        // Mover a otra carrera donde el codigo si es libre.
        putJson("/catalogos/grupos-academicos/{id}", id, "GRUPO_ACADEMICO_MODIFICAR",
                new AcademicGroupUpdateRequest("GQ-" + suffix, null, new AcademicGroupUpdateRequest.CarreraRef(carreraB)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.carreraId").value((int) carreraB));

        // Mover a otra carrera donde el codigo ya existe.
        putJson("/catalogos/grupos-academicos/{id}", id, "GRUPO_ACADEMICO_MODIFICAR",
                new AcademicGroupUpdateRequest("GZ-" + suffix, null, new AcademicGroupUpdateRequest.CarreraRef(carreraB)))
                .andExpect(status().isConflict());
    }

    @Test
    void groupUpdateWithNonexistentCareerReturns400() throws Exception {
        String suffix = suffix();
        short carrera = insertCarrera("CA-" + suffix, "Carrera A", "ACTIVO");
        short id = insertGrupo(carrera, "GR-" + suffix, "Grupo " + suffix, "ACTIVO");

        putJson("/catalogos/grupos-academicos/{id}", id, "GRUPO_ACADEMICO_MODIFICAR",
                new AcademicGroupUpdateRequest("GN-" + suffix, null, new AcademicGroupUpdateRequest.CarreraRef(MISSING_ID)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("BAD_REQUEST"))
                .andExpect(jsonPath("$.error.message").value("Carrera no encontrada: " + MISSING_ID));

        assertThat(jdbc.queryForObject("select codigo_grupo from grupo_academico where grupo_academico_id = ?",
                String.class, id)).isEqualTo("GR-" + suffix);
    }

    @Test
    void groupUpdateInvalidBodyReturns400() throws Exception {
        String suffix = suffix();
        short carrera = insertCarrera("CA-" + suffix, "Carrera A", "ACTIVO");
        short id = insertGrupo(carrera, "GR-" + suffix, "Grupo " + suffix, "ACTIVO");

        putJson("/catalogos/grupos-academicos/{id}", id, "GRUPO_ACADEMICO_MODIFICAR",
                new AcademicGroupUpdateRequest(" ", null, new AcademicGroupUpdateRequest.CarreraRef(carrera)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"));
        putJson("/catalogos/grupos-academicos/{id}", id, "GRUPO_ACADEMICO_MODIFICAR",
                new AcademicGroupUpdateRequest("G-" + suffix, null, new AcademicGroupUpdateRequest.CarreraRef(null)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"));
    }

    @Test
    void groupWithoutCareerCanBeRenamedKeepingCareerEmpty() throws Exception {
        String suffix = suffix();
        short id = insertGrupoSinCarrera("GS-" + suffix, "Grupo " + suffix);

        putJson("/catalogos/grupos-academicos/{id}", id, "GRUPO_ACADEMICO_MODIFICAR",
                new AcademicGroupUpdateRequest("GS-" + suffix, "Renombrado", null))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.nombreGrupo").value("Renombrado"));

        assertThat(jdbc.queryForObject("select carrera_id from grupo_academico where grupo_academico_id = ?",
                Short.class, id)).isNull();
    }

    @Test
    void groupWithParticipantsCannotChangeCareerButCanBeRenamed() throws Exception {
        String suffix = suffix();
        short carreraA = insertCarrera("CA-" + suffix, "Carrera A", "ACTIVO");
        short carreraB = insertCarrera("CB-" + suffix, "Carrera B", "ACTIVO");
        short id = insertGrupo(carreraA, "GR-" + suffix, "Grupo " + suffix, "ACTIVO");
        insertParticipante("P-" + suffix, carreraA, id);

        putJson("/catalogos/grupos-academicos/{id}", id, "GRUPO_ACADEMICO_MODIFICAR",
                new AcademicGroupUpdateRequest("GR-" + suffix, "Grupo", new AcademicGroupUpdateRequest.CarreraRef(carreraB)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.error.code").value("CONFLICT"));
        assertThat(jdbc.queryForObject("select carrera_id from grupo_academico where grupo_academico_id = ?",
                Short.class, id)).isEqualTo(carreraA);

        putJson("/catalogos/grupos-academicos/{id}", id, "GRUPO_ACADEMICO_MODIFICAR",
                new AcademicGroupUpdateRequest("GR2-" + suffix, "Grupo renombrado",
                        new AcademicGroupUpdateRequest.CarreraRef(carreraA)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.codigoGrupo").value("GR2-" + suffix));
    }

    @Test
    void groupUpdateWithoutPermissionReturns403() throws Exception {
        String suffix = suffix();
        short carrera = insertCarrera("CA-" + suffix, "Carrera A", "ACTIVO");
        short id = insertGrupo(carrera, "GR-" + suffix, "Grupo " + suffix, "ACTIVO");
        putJson("/catalogos/grupos-academicos/{id}", id, "GRUPO_ACADEMICO_CREAR",
                new AcademicGroupUpdateRequest("G-" + suffix, null, new AcademicGroupUpdateRequest.CarreraRef(carrera)))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.error.code").value("FORBIDDEN"));
    }

    // --------------------------------------------------------------- helpers

    private ResultActions putJson(String template, short id, String permission, Object body) throws Exception {
        return mvc.perform(put(template, id)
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

    private short insertSexo(String code, String name, String estado) {
        short id = jdbc.queryForObject(
                "insert into catalogo_sexo (codigo, nombre, estado) values (?, ?, ?::estado_general) returning sexo_id",
                Short.class, code, name, estado);
        sexoIds.add(id);
        return id;
    }

    private short insertCarrera(String code, String name, String estado) {
        short id = jdbc.queryForObject(
                "insert into carrera (codigo_carrera, nombre_carrera, estado) values (?, ?, ?::estado_general) "
                        + "returning carrera_id",
                Short.class, code, name, estado);
        carreraIds.add(id);
        return id;
    }

    private short insertCohorte(String code, String name, String estado) {
        short id = jdbc.queryForObject(
                "insert into cohorte (codigo_cohorte, nombre_cohorte, estado) values (?, ?, ?::estado_general) "
                        + "returning cohorte_id",
                Short.class, code, name, estado);
        cohorteIds.add(id);
        return id;
    }

    private short insertGrupo(short carreraId, String code, String name, String estado) {
        short id = jdbc.queryForObject(
                "insert into grupo_academico (carrera_id, codigo_grupo, nombre_grupo, estado) "
                        + "values (?, ?, ?, ?::estado_general) returning grupo_academico_id",
                Short.class, carreraId, code, name, estado);
        grupoIds.add(id);
        return id;
    }

    private short insertGrupoSinCarrera(String code, String name) {
        short id = jdbc.queryForObject(
                "insert into grupo_academico (codigo_grupo, nombre_grupo, estado) "
                        + "values (?, ?, 'ACTIVO'::estado_general) returning grupo_academico_id",
                Short.class, code, name);
        grupoIds.add(id);
        return id;
    }

    private void insertParticipante(String code, short carreraId, short grupoId) {
        UUID id = UUID.randomUUID();
        jdbc.update("insert into participante (participante_id, codigo_participante, nombres, apellidos, carrera_id, "
                + "grupo_academico_id) values (?, ?, 'Ana', 'Prueba', ?, ?)", id, code, carreraId, grupoId);
        participanteIds.add(id);
    }
}
