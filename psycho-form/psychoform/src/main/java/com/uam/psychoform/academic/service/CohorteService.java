package com.uam.psychoform.academic.service;

import com.uam.psychoform.academic.model.Cohorte;
import com.uam.psychoform.academic.repository.CohorteRepository;
import jakarta.persistence.EntityNotFoundException;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class CohorteService extends CatalogoService<Cohorte, Short> {

    private final CohorteRepository repository;

    public CohorteService(CohorteRepository repository) {
        super(repository);
        this.repository = repository;
    }

    @Transactional
    @PreAuthorize("@catalogPermissionEvaluator.canUpdate(authentication, #root.this)")
    public Cohorte actualizar(Short id, String codigoCohorte, String nombreCohorte, Short anio, String periodo) {
        Cohorte cohorte = repository.findById(id)
                .orElseThrow(() -> new EntityNotFoundException("Cohorte no encontrada: " + id));
        String codigoLimpio = codigoCohorte.trim();
        if (repository.existsByCodigoCohorteAndIdNot(codigoLimpio, id)) {
            throw new IllegalStateException("Ya existe una cohorte con el código " + codigoLimpio);
        }
        cohorte.setCodigoCohorte(codigoLimpio);
        cohorte.setNombreCohorte(nombreCohorte.trim());
        cohorte.setAnio(anio);
        cohorte.setPeriodo(vacioANulo(periodo));
        return repository.save(cohorte);
    }

    private static String vacioANulo(String value) {
        if (value == null) {
            return null;
        }
        String limpio = value.trim();
        return limpio.isEmpty() ? null : limpio;
    }
}
