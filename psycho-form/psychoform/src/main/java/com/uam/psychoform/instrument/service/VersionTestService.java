package com.uam.psychoform.instrument.service;

import com.uam.psychoform.instrument.model.EstadoVersionTest;
import com.uam.psychoform.instrument.model.VersionTest;
import com.uam.psychoform.instrument.repository.BaremoPublicationRepository;
import com.uam.psychoform.instrument.repository.ReglaCalificacionPublicationRepository;
import com.uam.psychoform.instrument.repository.VersionTestRepository;
import com.uam.psychoform.scoring.service.ScoringContextLoader;
import com.uam.psychoform.scoring.service.ScoringStrategyRegistry;
import com.uam.psychoform.scoring.service.strategy.ScoringConfiguration;
import com.uam.psychoform.scoring.service.strategy.ScoringStrategy;
import com.uam.psychoform.security.CurrentActor;
import com.uam.psychoform.security.SecurityPermissions;
import com.uam.psychoform.security.model.Usuario;
import com.uam.psychoform.security.repository.UsuarioRepository;
import jakarta.persistence.EntityNotFoundException;
import java.time.Clock;
import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.beans.factory.annotation.Autowired;

@Service
@Transactional(readOnly = true)
public class VersionTestService {
    private final VersionTestRepository repository;
    private final UsuarioRepository usuarios;
    private final CurrentActor currentActor;
    private final ReglaCalificacionPublicationRepository reglas;
    private final BaremoPublicationRepository baremos;
    private final ScoringStrategyRegistry strategies;
    private final ScoringContextLoader scoringLoader;
    private final Clock clock;

    public VersionTestService(VersionTestRepository repository) {
        this(repository, null, null, Clock.systemUTC(), null, null, null, null);
    }

    public VersionTestService(VersionTestRepository repository, UsuarioRepository usuarios, CurrentActor currentActor,
            Clock clock) {
        this(repository, usuarios, currentActor, clock, null, null, null, null);
    }

    @Autowired
    public VersionTestService(VersionTestRepository repository, UsuarioRepository usuarios, CurrentActor currentActor,
            Clock clock, ReglaCalificacionPublicationRepository reglas, BaremoPublicationRepository baremos,
            ScoringStrategyRegistry strategies, ScoringContextLoader scoringLoader) {
        this.repository = repository;
        this.usuarios = usuarios;
        this.currentActor = currentActor;
        this.reglas = reglas;
        this.baremos = baremos;
        this.strategies = strategies;
        this.scoringLoader = scoringLoader;
        this.clock = clock;
    }

    @Transactional
    @PreAuthorize(SecurityPermissions.TEST_CREAR)
    public VersionTest exigirBorrador(Long versionId) {
        VersionTest version = repository.findByIdForUpdate(versionId)
                .orElseThrow(() -> new EntityNotFoundException("Versión no encontrada: " + versionId));
        if (version.getEstado() != EstadoVersionTest.BORRADOR) {
            throw new IllegalStateException("La versión no puede modificarse fuera de BORRADOR");
        }
        return version;
    }

    @Transactional
    @PreAuthorize(SecurityPermissions.TEST_PUBLICAR)
    public VersionTest approveVersion(long versionId) {
        VersionTest version = repository.findByIdForUpdate(versionId)
                .orElseThrow(() -> new EntityNotFoundException("Versión no encontrada: " + versionId));
        if (version.getEstado() != EstadoVersionTest.BORRADOR && version.getEstado() != EstadoVersionTest.EN_REVISION) {
            throw new IllegalStateException("La versión no puede aprobarse en su estado actual");
        }
        if (version.getEstrategiaCalificacion() == null) {
            throw new IllegalStateException("La versión requiere estrategia de calificación para aprobarse");
        }
        // Se valida lo que se publicaria, para no dejar la version atrapada en APROBADO (no editable).
        validateScoringConfiguration(version, ScoringContextLoader.ConfigurationScope.PUBLICATION_CANDIDATE,
                "aprobar", true);
        UUID actorId = currentActor.usuarioId();
        Usuario actor = usuarios.findById(actorId)
                .orElseThrow(() -> new EntityNotFoundException("Usuario autenticado no encontrado: " + actorId));
        version.setEstado(EstadoVersionTest.APROBADO);
        version.setAprobadoPor(actor);
        version.setAprobadoEn(LocalDateTime.now(clock));
        repository.save(version);
        return version;
    }

    /** Devuelve una version APROBADO a BORRADOR para corregirla; limpia la aprobacion. */
    @Transactional
    @PreAuthorize(SecurityPermissions.TEST_PUBLICAR)
    public VersionTest returnToDraft(long versionId) {
        VersionTest version = repository.findByIdForUpdate(versionId)
                .orElseThrow(() -> new EntityNotFoundException("Versión no encontrada: " + versionId));
        if (version.getEstado() != EstadoVersionTest.APROBADO) {
            throw new IllegalStateException("Solo una versión aprobada puede devolverse a borrador");
        }
        version.setEstado(EstadoVersionTest.BORRADOR);
        version.setAprobadoPor(null);
        version.setAprobadoEn(null);
        repository.save(version);
        return version;
    }

    @Transactional
    @PreAuthorize(SecurityPermissions.TEST_PUBLICAR)
    public VersionTest publishVersion(long versionId) {
        VersionTest version = repository.findByIdForUpdate(versionId)
                .orElseThrow(() -> new EntityNotFoundException("Versión no encontrada: " + versionId));
        if (version.getEstado() != EstadoVersionTest.APROBADO) {
            throw new IllegalStateException("La versión debe estar aprobada antes de publicarse");
        }
        if (version.getEstrategiaCalificacion() == null) {
            throw new IllegalStateException("La versión requiere estrategia de calificación para publicarse");
        }
        // Se resuelve antes de promover: los UPDATE masivos de reglas y baremos limpian el contexto de persistencia y
        // dejan desconectadas la version y su estrategia (perezosa).
        ScoringStrategy strategy = strategies.require(version.getEstrategiaCalificacion());
        UUID actorId = currentActor.usuarioId();
        Usuario actor = usuarios.findById(actorId)
                .orElseThrow(() -> new EntityNotFoundException("Usuario autenticado no encontrado: " + actorId));
        LocalDateTime approvedAt = LocalDateTime.now(clock);
        int publishedRules = reglas.publishActiveByVersionId(versionId, actor, approvedAt);
        if (publishedRules == 0) {
            throw new IllegalStateException("La versión requiere reglas de calificación activas para publicarse");
        }
        baremos.publishActiveByVersionId(versionId, actor, approvedAt);
        validateScoringConfiguration(strategy, versionId, ScoringContextLoader.ConfigurationScope.OFFICIAL,
                "publicar", false);
        // Se vuelve a leer la version (el bloqueo de fila sigue tomado en esta transaccion) para cambiar su estado
        // sobre una entidad administrada y devolverla con sus asociaciones accesibles.
        VersionTest managed = repository.findByIdForUpdate(versionId)
                .orElseThrow(() -> new EntityNotFoundException("Versión no encontrada: " + versionId));
        managed.setEstado(EstadoVersionTest.PUBLICADO);
        managed.setPublicadoEn(LocalDateTime.now(clock));
        repository.save(managed);
        return managed;
    }

    /**
     * La estrategia de la version debe estar implementada y aceptar su configuracion. Al publicar corre despues de
     * promover reglas y baremos (configuracion oficial) y antes de marcar PUBLICADO; al aprobar evalua las reglas que se
     * publicarian. Ambos casos en la misma transaccion que el cambio de estado.
     */
    private void validateScoringConfiguration(VersionTest version, ScoringContextLoader.ConfigurationScope scope,
            String action, boolean requireRules) {
        validateScoringConfiguration(strategies.require(version.getEstrategiaCalificacion()), version.getId(), scope,
                action, requireRules);
    }

    private void validateScoringConfiguration(ScoringStrategy strategy, Long versionId,
            ScoringContextLoader.ConfigurationScope scope, String action, boolean requireRules) {
        ScoringConfiguration configuration = scope == ScoringContextLoader.ConfigurationScope.OFFICIAL
                ? scoringLoader.loadConfiguration(versionId)
                : scoringLoader.loadConfiguration(versionId, scope);
        if (requireRules && configuration.rules().isEmpty()) {
            throw new IllegalStateException("La versión requiere reglas de calificación activas para publicarse");
        }
        List<String> problems = strategy.validateConfiguration(configuration);
        if (!problems.isEmpty()) {
            throw new IllegalStateException(
                    "La version no se puede " + action + ": " + String.join("; ", problems));
        }
    }
}
