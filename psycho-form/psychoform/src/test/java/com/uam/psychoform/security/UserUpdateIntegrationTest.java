package com.uam.psychoform.security;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.uam.psychoform.PsychoformApplication;
import com.uam.psychoform.security.dto.UpdateUserRequest;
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
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

@SpringBootTest(classes = PsychoformApplication.class)
@AutoConfigureMockMvc
class UserUpdateIntegrationTest {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String ORIGINAL_HASH = "hash-original-no-cambia";

    @Autowired
    private MockMvc mvc;

    @Autowired
    private JwtService jwt;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private PlatformTransactionManager txManager;

    @Autowired
    private PasswordEncoder passwordEncoder;

    private final List<UUID> userIds = new ArrayList<>();

    @AfterEach
    void cleanup() {
        new TransactionTemplate(txManager).executeWithoutResult(status -> {
            jdbc.execute("set local session_replication_role = replica");
            for (UUID id : userIds) {
                jdbc.update("delete from auditoria where entidad = 'usuario' and entidad_id = ?", id.toString());
                jdbc.update("delete from usuario where usuario_id = ?", id);
            }
        });
    }

    @Test
    void updateSucceedsTrimsKeepsPasswordStatusAndWritesAuditWithoutSecrets() throws Exception {
        String s = suffix();
        UUID id = insertUser("old-" + s, "old-" + s + "@test.local", "Nombre Viejo", "INACTIVO");

        putJson(id, "USUARIO_MODIFICAR",
                new UpdateUserRequest("  new-" + s + " ", "new-" + s + "@test.local", "  Nombre Nuevo ", null))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.success").value(true))
                .andExpect(jsonPath("$.data.id").value(id.toString()))
                .andExpect(jsonPath("$.data.username").value("new-" + s))
                .andExpect(jsonPath("$.data.email").value("new-" + s + "@test.local"))
                .andExpect(jsonPath("$.data.fullName").value("Nombre Nuevo"))
                .andExpect(jsonPath("$.data.status").value("INACTIVO"))
                .andExpect(jsonPath("$.data.hashContrasena").doesNotExist());

        Map<String, Object> row = jdbc.queryForMap(
                "select nombre_usuario, correo, nombre_completo, hash_contrasena, estado::text as estado, "
                        + "(actualizado_en > creado_en) as updated from usuario where usuario_id = ?", id);
        assertThat(row.get("nombre_usuario")).isEqualTo("new-" + s);
        assertThat(row.get("correo")).isEqualTo("new-" + s + "@test.local");
        assertThat(row.get("nombre_completo")).isEqualTo("Nombre Nuevo");
        assertThat(row.get("hash_contrasena")).isEqualTo(ORIGINAL_HASH);
        assertThat(row.get("estado")).isEqualTo("INACTIVO");
        assertThat(row.get("updated")).isEqualTo(true);

        List<Map<String, Object>> audits = jdbc.queryForList(
                "select accion, valor_anterior::text as anterior, valor_nuevo::text as nuevo from auditoria "
                        + "where entidad = 'usuario' and entidad_id = ?", id.toString());
        assertThat(audits).hasSize(1);
        assertThat(audits.get(0).get("accion")).isEqualTo("USUARIO_ACTUALIZADO");
        JsonNode previous = JSON.readTree((String) audits.get(0).get("anterior"));
        JsonNode next = JSON.readTree((String) audits.get(0).get("nuevo"));
        assertThat(previous.path("username").asText()).isEqualTo("old-" + s);
        assertThat(previous.path("email").asText()).isEqualTo("old-" + s + "@test.local");
        assertThat(previous.path("fullName").asText()).isEqualTo("Nombre Viejo");
        assertThat(next.path("username").asText()).isEqualTo("new-" + s);
        assertThat(next.path("fullName").asText()).isEqualTo("Nombre Nuevo");
        assertThat(next.path("passwordReset").asBoolean(true)).isFalse();
        assertThat((String) audits.get(0).get("nuevo")).doesNotContainIgnoringCase("hash");
    }

    @Test
    void blankPasswordKeepsHashAndNonBlankPasswordChangesItWithoutLeakingInAudit() throws Exception {
        String s = suffix();
        UUID id = insertUser("pw-" + s, "pw-" + s + "@test.local", "Usuario Clave", "ACTIVO");

        putJson(id, "USUARIO_MODIFICAR", new UpdateUserRequest("pw-" + s, "pw-" + s + "@test.local", "Usuario Clave", "   "))
                .andExpect(status().isOk());
        assertThat(hashOf(id)).isEqualTo(ORIGINAL_HASH);

        String newPassword = "NuevaClave-" + s + "!";
        putJson(id, "USUARIO_MODIFICAR", new UpdateUserRequest("pw-" + s, "pw-" + s + "@test.local", "Usuario Clave", newPassword))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("ACTIVO"));

        String hash = hashOf(id);
        assertThat(hash).isNotEqualTo(ORIGINAL_HASH);
        assertThat(passwordEncoder.matches(newPassword, hash)).isTrue();

        List<String> newValues = jdbc.queryForList(
                "select valor_nuevo::text from auditoria where entidad = 'usuario' and entidad_id = ? order by auditoria_id",
                String.class, id.toString());
        assertThat(newValues).hasSize(2);
        assertThat(JSON.readTree(newValues.get(0)).path("passwordReset").asBoolean(true)).isFalse();
        assertThat(JSON.readTree(newValues.get(1)).path("passwordReset").asBoolean(false)).isTrue();
        List<String> allAudit = jdbc.queryForList(
                "select coalesce(valor_anterior::text, '') || coalesce(valor_nuevo::text, '') from auditoria "
                        + "where entidad = 'usuario' and entidad_id = ?", String.class, id.toString());
        assertThat(String.join("", allAudit)).doesNotContain(newPassword).doesNotContain(hash).doesNotContain(ORIGINAL_HASH);
    }

    @Test
    void sameUsernameAndEmailAreAcceptedForTheSameUser() throws Exception {
        String s = suffix();
        UUID id = insertUser("same-" + s, "same-" + s + "@test.local", "Mismo", "ACTIVO");
        putJson(id, "USUARIO_MODIFICAR", new UpdateUserRequest("same-" + s, "same-" + s + "@test.local", "Otro Nombre", null))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.fullName").value("Otro Nombre"));
    }

    @Test
    void missingUserReturns404() throws Exception {
        String s = suffix();
        putJson(UUID.randomUUID(), "USUARIO_MODIFICAR", new UpdateUserRequest("u-" + s, "u-" + s + "@test.local", "N", null))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.error.code").value("NOT_FOUND"));
    }

    @Test
    void duplicateUsernameReturns409AndDoesNotModify() throws Exception {
        String s = suffix();
        UUID id = insertUser("a-" + s, "a-" + s + "@test.local", "A", "ACTIVO");
        insertUser("b-" + s, "b-" + s + "@test.local", "B", "ACTIVO");

        putJson(id, "USUARIO_MODIFICAR", new UpdateUserRequest("b-" + s, "a2-" + s + "@test.local", "Cambiado", null))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.error.code").value("CONFLICT"))
                .andExpect(jsonPath("$.error.message").value("Ya existe un usuario con el nombre de usuario b-" + s));

        assertThat(jdbc.queryForObject("select nombre_completo from usuario where usuario_id = ?", String.class, id))
                .isEqualTo("A");
        assertThat(jdbc.queryForObject(
                "select count(*) from auditoria where entidad = 'usuario' and entidad_id = ?", Integer.class, id.toString()))
                .isZero();
    }

    @Test
    void duplicateEmailReturns409() throws Exception {
        String s = suffix();
        UUID id = insertUser("a-" + s, "a-" + s + "@test.local", "A", "ACTIVO");
        insertUser("b-" + s, "b-" + s + "@test.local", "B", "ACTIVO");

        putJson(id, "USUARIO_MODIFICAR", new UpdateUserRequest("a2-" + s, "b-" + s + "@test.local", "Cambiado", null))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.error.code").value("CONFLICT"))
                .andExpect(jsonPath("$.error.message").value("Ya existe un usuario con el correo b-" + s + "@test.local"));
    }

    @Test
    void invalidBodyReturns400() throws Exception {
        String s = suffix();
        UUID id = insertUser("v-" + s, "v-" + s + "@test.local", "V", "ACTIVO");

        putJson(id, "USUARIO_MODIFICAR", new UpdateUserRequest(" ", "v-" + s + "@test.local", "V", null))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"));
        putJson(id, "USUARIO_MODIFICAR", new UpdateUserRequest("v-" + s, "no-es-correo", "V", null))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"));
        putJson(id, "USUARIO_MODIFICAR", new UpdateUserRequest("v-" + s, "v-" + s + "@test.local", "", null))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"));
        putJson(id, "USUARIO_MODIFICAR", new UpdateUserRequest("x".repeat(81), "v-" + s + "@test.local", "V", null))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.error.code").value("VALIDATION_ERROR"));
    }

    @Test
    void withoutPermissionReturns403AndUnauthenticatedReturns401() throws Exception {
        String s = suffix();
        UUID id = insertUser("p-" + s, "p-" + s + "@test.local", "P", "ACTIVO");
        String body = JSON.writeValueAsString(new UpdateUserRequest("p2-" + s, "p2-" + s + "@test.local", "P", null));

        mvc.perform(put("/users/{id}", id).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isUnauthorized());
        putJson(id, "USUARIO_LEER", new UpdateUserRequest("p2-" + s, "p2-" + s + "@test.local", "P", null))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.error.code").value("FORBIDDEN"));
        putJson(id, "USUARIO_CREAR", new UpdateUserRequest("p2-" + s, "p2-" + s + "@test.local", "P", null))
                .andExpect(status().isForbidden());
    }

    private ResultActions putJson(UUID id, String permission, Object body) throws Exception {
        return mvc.perform(put("/users/{id}", id)
                .header("Authorization", "Bearer " + jwt.emitir(UUID.randomUUID(), "admin", Set.of(permission), Set.of("TEST")))
                .contentType(MediaType.APPLICATION_JSON)
                .content(JSON.writeValueAsString(body)));
    }

    private UUID insertUser(String username, String email, String fullName, String estado) {
        UUID id = jdbc.queryForObject(
                "insert into usuario (nombre_usuario, correo, hash_contrasena, nombre_completo, estado, creado_en, actualizado_en) "
                        + "values (?, ?, ?, ?, ?::estado_general, now() - interval '1 day', now() - interval '1 day') "
                        + "returning usuario_id",
                UUID.class, username, email, ORIGINAL_HASH, fullName, estado);
        userIds.add(id);
        return id;
    }

    private String hashOf(UUID id) {
        return jdbc.queryForObject("select hash_contrasena from usuario where usuario_id = ?", String.class, id);
    }

    private static String suffix() {
        return UUID.randomUUID().toString().substring(0, 8);
    }
}
