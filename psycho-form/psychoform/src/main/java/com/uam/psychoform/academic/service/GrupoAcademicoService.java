package com.uam.psychoform.academic.service;

import com.uam.psychoform.academic.model.Carrera;
import com.uam.psychoform.academic.repository.CarreraRepository;
import com.uam.psychoform.academic.model.GrupoAcademico;
import com.uam.psychoform.academic.repository.GrupoAcademicoRepository;
import com.uam.psychoform.academic.repository.ParticipanteRepository;
import jakarta.persistence.EntityNotFoundException;
import java.util.Objects;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class GrupoAcademicoService extends CatalogoService<GrupoAcademico, Short> {

    private final GrupoAcademicoRepository repository;
    private final CarreraRepository carreras;
    private final ParticipanteRepository participantes;

    public GrupoAcademicoService(GrupoAcademicoRepository repository, CarreraRepository carreras,
            ParticipanteRepository participantes) {
        super(repository);
        this.repository = repository;
        this.carreras = carreras;
        this.participantes = participantes;
    }

    @Transactional
    @PreAuthorize("@catalogPermissionEvaluator.canUpdate(authentication, #root.this)")
    public GrupoAcademico actualizar(Short id, String codigoGrupo, String nombreGrupo, Short carreraId) {
        GrupoAcademico grupo = repository.findById(id)
                .orElseThrow(() -> new EntityNotFoundException("Grupo académico no encontrado: " + id));
        Carrera carrera = carreraId == null ? null
                : carreras.findById(carreraId)
                        .orElseThrow(() -> new IllegalArgumentException("Carrera no encontrada: " + carreraId));
        String codigoLimpio = codigoGrupo.trim();
        boolean duplicado = carreraId == null
                ? repository.existsByCarreraIsNullAndCodigoGrupoAndIdNot(codigoLimpio, id)
                : repository.existsByCarreraIdAndCodigoGrupoAndIdNot(carreraId, codigoLimpio, id);
        if (duplicado) {
            throw new IllegalStateException(carrera == null
                    ? "Ya existe un grupo sin carrera con el código " + codigoLimpio
                    : "Ya existe un grupo con el código " + codigoLimpio + " en la carrera "
                            + carrera.getCodigoCarrera());
        }
        Short carreraActualId = grupo.getCarrera() == null ? null : grupo.getCarrera().getId();
        // Cambiar la carrera dejaria a los participantes del grupo con una carrera incompatible.
        if (!Objects.equals(carreraActualId, carreraId) && participantes.existsByGrupoAcademicoId(id)) {
            throw new IllegalStateException("No se puede cambiar la carrera del grupo " + grupo.getCodigoGrupo()
                    + " porque tiene participantes asignados");
        }
        grupo.setCarrera(carrera);
        grupo.setCodigoGrupo(codigoLimpio);
        grupo.setNombreGrupo(vacioANulo(nombreGrupo));
        return repository.save(grupo);
    }

    private static String vacioANulo(String value) {
        if (value == null) {
            return null;
        }
        String limpio = value.trim();
        return limpio.isEmpty() ? null : limpio;
    }
}
