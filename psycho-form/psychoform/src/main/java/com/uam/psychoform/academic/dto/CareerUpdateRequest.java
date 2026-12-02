package com.uam.psychoform.academic.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record CareerUpdateRequest(
        @NotBlank @Size(max = 30) String codigoCarrera,
        @NotBlank @Size(max = 150) String nombreCarrera) {
}
