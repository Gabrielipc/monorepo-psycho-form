package com.uam.psychoform.academic.service;

import com.uam.psychoform.academic.model.CatalogoSexo;
import com.uam.psychoform.academic.repository.CatalogoSexoRepository;
import jakarta.persistence.EntityNotFoundException;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class CatalogoSexoService extends CatalogoService<CatalogoSexo, Short> {

    private final CatalogoSexoRepository repository;

    public CatalogoSexoService(CatalogoSexoRepository repository) {
        super(repository);
        this.repository = repository;
    }

    @Transactional
    @PreAuthorize("@catalogPermissionEvaluator.canUpdate(authentication, #root.this)")
    public CatalogoSexo actualizar(Short id, String codigo, String nombre) {
        CatalogoSexo sexo = repository.findById(id)
                .orElseThrow(() -> new EntityNotFoundException("Sexo no encontrado: " + id));
        String codigoLimpio = codigo.trim();
        if (repository.existsByCodigoAndIdNot(codigoLimpio, id)) {
            throw new IllegalStateException("Ya existe un sexo con el código " + codigoLimpio);
        }
        sexo.setCodigo(codigoLimpio);
        sexo.setNombre(nombre.trim());
        return repository.save(sexo);
    }
}
