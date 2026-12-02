package com.uam.psychoform.security.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.uam.psychoform.audit.service.AuditLogService;
import com.uam.psychoform.security.model.*;
import com.uam.psychoform.security.repository.*;
import com.uam.psychoform.security.SecurityPermissions;
import jakarta.persistence.EntityNotFoundException;
import java.time.Clock;
import java.time.LocalDateTime;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.stream.Collectors;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional(readOnly = true)
public class UserManagementService {
    private static final ObjectMapper JSON = new ObjectMapper();

    private final UsuarioRepository usuarios;
    private final RolRepository roles;
    private final PermissionRepository permisos;
    private final UsuarioRolRepository usuarioRoles;
    private final RolPermisoRepository rolPermisos;
    private final PasswordEncoder passwordEncoder;
    private final AuditLogService audit;
    private final Clock clock;

    public UserManagementService(UsuarioRepository usuarios, RolRepository roles, PermissionRepository permisos,
            UsuarioRolRepository usuarioRoles, RolPermisoRepository rolPermisos, PasswordEncoder passwordEncoder,
            AuditLogService audit, Clock clock) {
        this.usuarios = usuarios;
        this.roles = roles;
        this.permisos = permisos;
        this.usuarioRoles = usuarioRoles;
        this.rolPermisos = rolPermisos;
        this.passwordEncoder = passwordEncoder;
        this.audit = audit;
        this.clock = clock;
    }

    @PreAuthorize(SecurityPermissions.USUARIO_LEER)
    public List<Usuario> listUsers() {
        return usuarios.findAll();
    }

    @PreAuthorize(SecurityPermissions.USUARIO_LEER)
    public PermissionMatrix permissionMatrix() {
        List<String> permissionColumns = permisos.findAllByOrderByCodigoAsc().stream()
                .map(Permiso::getCodigo)
                .toList();
        Map<UUID, TreeSet<String>> rolesByUser = usuarioRoles.findAllUserRoleNames().stream()
                .collect(Collectors.groupingBy(UserRoleName::userId, Collectors.mapping(UserRoleName::roleName,
                        Collectors.toCollection(TreeSet::new))));
        Map<UUID, TreeSet<String>> permissionsByUser = rolPermisos.findAllEffectivePermissionCodesByUsuario().stream()
                .collect(Collectors.groupingBy(UserPermissionCode::userId,
                        Collectors.mapping(UserPermissionCode::permissionCode, Collectors.toCollection(TreeSet::new))));

        List<UserPermissionRow> rows = usuarios.findAll().stream()
                .sorted(Comparator.comparing(Usuario::getNombreUsuario, String.CASE_INSENSITIVE_ORDER))
                .map(user -> toPermissionRow(user, permissionColumns, rolesByUser, permissionsByUser))
                .toList();
        return new PermissionMatrix(permissionColumns, rows);
    }

    @Transactional
    @PreAuthorize(SecurityPermissions.USUARIO_CREAR)
    public Usuario createUser(CreateUserCommand command) {
        LocalDateTime now = LocalDateTime.now(clock);
        Usuario usuario = new Usuario();
        usuario.setId(UUID.randomUUID());
        usuario.setNombreUsuario(command.username());
        usuario.setCorreo(command.email());
        usuario.setNombreCompleto(command.fullName());
        usuario.setHashContrasena(passwordEncoder.encode(command.password()));
        usuario.setEstado(command.status() == null ? EstadoGeneral.ACTIVO : command.status());
        usuario.setCreadoEn(now);
        usuario.setActualizadoEn(now);
        return usuarios.save(usuario);
    }

    @Transactional
    @PreAuthorize(SecurityPermissions.USUARIO_MODIFICAR)
    public Usuario updateUser(UUID id, UpdateUserCommand command) {
        Usuario usuario = usuarios.findById(id)
                .orElseThrow(() -> new EntityNotFoundException("Usuario no encontrado: " + id));
        String username = command.username().trim();
        String email = command.email().trim();
        String fullName = command.fullName().trim();
        if (usuarios.existsByNombreUsuarioAndIdNot(username, id)) {
            throw new IllegalStateException("Ya existe un usuario con el nombre de usuario " + username);
        }
        if (usuarios.existsByCorreoAndIdNot(email, id)) {
            throw new IllegalStateException("Ya existe un usuario con el correo " + email);
        }
        String previousJson = auditJson(usuario.getNombreUsuario(), usuario.getCorreo(), usuario.getNombreCompleto(),
                null);
        usuario.setNombreUsuario(username);
        usuario.setCorreo(email);
        usuario.setNombreCompleto(fullName);
        boolean passwordReset = command.password() != null && !command.password().isBlank();
        if (passwordReset) {
            usuario.setHashContrasena(passwordEncoder.encode(command.password()));
        }
        usuario.setActualizadoEn(LocalDateTime.now(clock));
        Usuario saved = usuarios.save(usuario);
        audit.recordTrusted(new AuditLogService.AuditEvent("USUARIO_ACTUALIZADO", "usuario", id.toString(),
                previousJson, auditJson(username, email, fullName, passwordReset), null, null));
        return saved;
    }

    private static String auditJson(String username, String email, String fullName, Boolean passwordReset) {
        Map<String, Object> values = new LinkedHashMap<>();
        values.put("username", username);
        values.put("email", email);
        values.put("fullName", fullName);
        if (passwordReset != null) {
            values.put("passwordReset", passwordReset);
        }
        try {
            return JSON.writeValueAsString(values);
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException("No se pudo serializar la auditoria", ex);
        }
    }

    @Transactional
    @PreAuthorize(SecurityPermissions.USUARIO_MODIFICAR)
    public Usuario updateStatus(UUID id, EstadoGeneral status) {
        Usuario usuario = usuarios.findById(id).orElseThrow(() -> new EntityNotFoundException("Usuario no encontrado: " + id));
        usuario.setEstado(status);
        usuario.setActualizadoEn(LocalDateTime.now(clock));
        return usuarios.save(usuario);
    }

    @Transactional
    @PreAuthorize(SecurityPermissions.USUARIO_MODIFICAR)
    public void assignRole(UUID userId, Short roleId) {
        Usuario usuario = usuarios.findById(userId).orElseThrow(() -> new EntityNotFoundException("Usuario no encontrado: " + userId));
        Rol rol = roles.findById(roleId).orElseThrow(() -> new EntityNotFoundException("Rol no encontrado: " + roleId));
        usuarioRoles.save(new UsuarioRol(usuario, rol));
    }

    @Transactional
    @PreAuthorize(SecurityPermissions.USUARIO_MODIFICAR)
    public void removeRole(UUID userId, Short roleId) {
        usuarioRoles.deleteById(new UsuarioRolId(userId, roleId));
    }

    @PreAuthorize(SecurityPermissions.ROL_LEER)
    public List<Rol> listRoles() {
        return roles.findAll();
    }

    @PreAuthorize(SecurityPermissions.ROL_LEER)
    public List<Permiso> listPermissions() {
        return permisos.findAll();
    }

    @PreAuthorize(SecurityPermissions.ROL_LEER)
    public List<Permiso> rolePermissions(Short roleId) {
        roles.findById(roleId).orElseThrow(() -> new EntityNotFoundException("Rol no encontrado "+ roleId));
        return rolPermisos.findPermisosByRolId(roleId);
    }
    
    @Transactional
    @PreAuthorize(SecurityPermissions.ROL_MODIFICAR)
    public void replaceRolePermissions(Short roleId, Set<Short> permissionIds) {
        Rol rol = roles.findById(roleId).orElseThrow(() -> new EntityNotFoundException("Rol no encontrado: " + roleId));
        for (Permiso permiso : permisos.findAll()) {
            RolPermisoId id = new RolPermisoId(roleId, permiso.getId());
            if (permissionIds.contains(permiso.getId())) {
                rolPermisos.save(new RolPermiso(rol, permiso));
            } else if (rolPermisos.existsById(id)) {
                rolPermisos.deleteById(id);
            }
        }
    }

    public record CreateUserCommand(String username, String email, String fullName, String password,
            EstadoGeneral status) {
    }

    public record UpdateUserCommand(String username, String email, String fullName, String password) {
    }

    public record PermissionMatrix(List<String> permissionColumns, List<UserPermissionRow> users) {
    }

    public record UserPermissionRow(UUID userId, String username, String email, String fullName, EstadoGeneral status,
            List<String> roles, List<String> permissions, Map<String, Boolean> matrix) {
    }

    private static UserPermissionRow toPermissionRow(Usuario user, List<String> permissionColumns,
            Map<UUID, TreeSet<String>> rolesByUser, Map<UUID, TreeSet<String>> permissionsByUser) {
        List<String> userRoles = List.copyOf(rolesByUser.getOrDefault(user.getId(), new TreeSet<>()));
        List<String> userPermissions = List.copyOf(permissionsByUser.getOrDefault(user.getId(), new TreeSet<>()));
        Set<String> permissionSet = Set.copyOf(userPermissions);
        Map<String, Boolean> matrix = new LinkedHashMap<>();
        for (String permission : permissionColumns) {
            matrix.put(permission, permissionSet.contains(permission));
        }
        return new UserPermissionRow(user.getId(), user.getNombreUsuario(), user.getCorreo(), user.getNombreCompleto(),
                user.getEstado(), userRoles, userPermissions, matrix);
    }
}
