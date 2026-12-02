package com.uam.psychoform.assessment.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.LocalDateTime;

public record UpdateSessionRequest(
        @NotBlank @Size(max = 80) String code,
        @NotBlank @Size(max = 150) String name,
        String description,
        @NotNull LocalDateTime scheduledStart,
        LocalDateTime scheduledEnd,
        @Size(max = 150) String location) {
}
