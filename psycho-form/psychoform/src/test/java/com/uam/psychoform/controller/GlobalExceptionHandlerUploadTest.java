package com.uam.psychoform.controller;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MaxUploadSizeExceededException;

class GlobalExceptionHandlerUploadTest {
    private final MockMvc mvc = MockMvcBuilders.standaloneSetup(new OversizedUploadController())
            .setControllerAdvice(new GlobalExceptionHandler())
            .build();

    @Test
    void maxUploadSizeExceededReturns413WithFriendlyMessage() throws Exception {
        mvc.perform(post("/test/upload-too-large"))
                .andExpect(status().isContentTooLarge())
                .andExpect(jsonPath("$.success").value(false))
                .andExpect(jsonPath("$.error.code").value("PAYLOAD_TOO_LARGE"))
                .andExpect(jsonPath("$.error.message")
                        .value("La imagen supera el tamaño máximo permitido de 25 MB."));
    }

    @RestController
    private static final class OversizedUploadController {
        @PostMapping("/test/upload-too-large")
        void upload() {
            throw new MaxUploadSizeExceededException(1_048_576L,
                    new RuntimeException("org.apache.tomcat.util.http.fileupload.impl.FileSizeLimitExceededException: "
                            + "The field file exceeds its maximum permitted size of 1048576 bytes"));
        }
    }
}
