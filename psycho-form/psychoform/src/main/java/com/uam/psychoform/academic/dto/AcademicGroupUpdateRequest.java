package com.uam.psychoform.academic.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

public record AcademicGroupUpdateRequest(
        @NotBlank @Size(max = 50) String codigoGrupo,
        @Size(max = 100) String nombreGrupo,
        /* Opcional: los grupos existentes pueden no tener carrera (el POST tambien lo admite). */
        @Valid CarreraRef carrera) {

    public record CarreraRef(@NotNull Short id) {
    }
}
