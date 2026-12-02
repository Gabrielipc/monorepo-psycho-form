package com.uam.psychoform.academic.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

public record SexUpdateRequest(
        @NotBlank @Size(max = 20) String codigo,
        @NotBlank @Size(max = 80) String nombre) {
}
