package com.uam.psychoform.academic.service;

import com.uam.psychoform.academic.model.Carrera;
import com.uam.psychoform.academic.repository.CarreraRepository;
import jakarta.persistence.EntityNotFoundException;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class CarreraService extends CatalogoService<Carrera, Short> {

    private final CarreraRepository repository;

    public CarreraService(CarreraRepository repository) {
        super(repository);
        this.repository = repository;
    }

    @Transactional
    @PreAuthorize("@catalogPermissionEvaluator.canUpdate(authentication, #root.this)")
    public Carrera actualizar(Short id, String codigoCarrera, String nombreCarrera) {
        Carrera carrera = repository.findById(id)
                .orElseThrow(() -> new EntityNotFoundException("Carrera no encontrada: " + id));
        String codigoLimpio = codigoCarrera.trim();
        if (repository.existsByCodigoCarreraAndIdNot(codigoLimpio, id)) {
            throw new IllegalStateException("Ya existe una carrera con el código " + codigoLimpio);
        }
        carrera.setCodigoCarrera(codigoLimpio);
        carrera.setNombreCarrera(nombreCarrera.trim());
        return repository.save(carrera);
    }
}
