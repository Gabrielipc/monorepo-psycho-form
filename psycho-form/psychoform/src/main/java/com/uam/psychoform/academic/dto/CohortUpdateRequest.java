package com.uam.psychoform.academic.dto;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record CohortUpdateRequest(
        @NotBlank @Size(max = 30) String codigoCohorte,
        @NotBlank @Size(max = 100) String nombreCohorte,
        @Min(1900) @Max(2100) Short anio,
        @Size(max = 30) String periodo) {
}
