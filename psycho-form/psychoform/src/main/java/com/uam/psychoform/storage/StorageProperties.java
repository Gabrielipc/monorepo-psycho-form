package com.uam.psychoform.storage;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.ConstructorBinding;
import org.springframework.boot.context.properties.bind.DefaultValue;

@ConfigurationProperties(prefix = "storage.s3")
public record StorageProperties(
        String endpoint,
        String region,
        String bucket,
        String accessKey,
        String secretKey,
        boolean pathStyle,
        @DefaultValue("true") boolean verifyOnStartup,
        @DefaultValue("5s") Duration startupTimeout) {

    public static final Duration DEFAULT_STARTUP_TIMEOUT = Duration.ofSeconds(5);

    @ConstructorBinding
    public StorageProperties {
        if (startupTimeout == null || startupTimeout.isNegative() || startupTimeout.isZero()) {
            startupTimeout = DEFAULT_STARTUP_TIMEOUT;
        }
    }

    public StorageProperties(
            String endpoint,
            String region,
            String bucket,
            String accessKey,
            String secretKey,
            boolean pathStyle,
            boolean verifyOnStartup) {
        this(endpoint, region, bucket, accessKey, secretKey, pathStyle, verifyOnStartup, DEFAULT_STARTUP_TIMEOUT);
    }
}
