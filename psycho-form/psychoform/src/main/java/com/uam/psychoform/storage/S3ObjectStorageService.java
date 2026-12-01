package com.uam.psychoform.storage;

import jakarta.annotation.PostConstruct;
import java.net.URI;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import org.springframework.stereotype.Service;
import software.amazon.awssdk.auth.credentials.AwsBasicCredentials;
import software.amazon.awssdk.auth.credentials.StaticCredentialsProvider;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.retries.DefaultRetryStrategy;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.S3ClientBuilder;
import software.amazon.awssdk.services.s3.model.DeleteObjectRequest;
import software.amazon.awssdk.services.s3.model.GetObjectRequest;
import software.amazon.awssdk.services.s3.model.HeadBucketRequest;
import software.amazon.awssdk.services.s3.model.PutObjectRequest;

@Service
public class S3ObjectStorageService implements ObjectStorageService {
    private final StorageProperties properties;

    public S3ObjectStorageService(StorageProperties properties) {
        validateConfigured(properties);
        this.properties = properties;
    }

    @PostConstruct
    public void verifyBucketAccessOnStartup() {
        if (!properties.verifyOnStartup()) {
            return;
        }
        Duration timeout = properties.startupTimeout();
        try (S3Client client = clientBuilder()
                .overrideConfiguration(override -> override
                        .apiCallTimeout(timeout)
                        .apiCallAttemptTimeout(timeout)
                        .retryStrategy(DefaultRetryStrategy.doNotRetry()))
                .build()) {
            client.headBucket(HeadBucketRequest.builder()
                    .bucket(properties.bucket())
                    .build());
        } catch (RuntimeException ex) {
            throw new IllegalStateException(
                    "No se pudo verificar el acceso al bucket S3 al arrancar (endpoint: "
                            + properties.endpoint() + ", bucket: " + properties.bucket()
                            + "). Revisa las variables BFA_STORAGE_S3_* y asegúrate de que Supabase esté levantado (./dev.sh up).",
                    ex);
        }
    }

    @Override
    public StoredObject putObject(String key, String contentType, byte[] bytes) {
        PutObjectRequest request = PutObjectRequest.builder()
                .bucket(properties.bucket())
                .key(key)
                .contentType(contentType)
                .contentLength((long) bytes.length)
                .build();
        try (S3Client client = client()) {
            return new StoredObject(key, client.putObject(request, RequestBody.fromBytes(bytes)).eTag());
        }
    }

    @Override
    public void deleteObject(String key) {
        DeleteObjectRequest request = DeleteObjectRequest.builder()
                .bucket(properties.bucket())
                .key(key)
                .build();
        try (S3Client client = client()) {
            client.deleteObject(request);
        }
    }

    @Override
    public byte[] getObject(String key) {
        GetObjectRequest request = GetObjectRequest.builder()
                .bucket(properties.bucket())
                .key(key)
                .build();
        try (S3Client client = client()) {
            return client.getObjectAsBytes(request).asByteArray();
        }
    }

    private S3Client client() {
        return clientBuilder().build();
    }

    private S3ClientBuilder clientBuilder() {
        return S3Client.builder()
                .endpointOverride(URI.create(properties.endpoint()))
                .region(Region.of(properties.region()))
                .credentialsProvider(StaticCredentialsProvider.create(
                        AwsBasicCredentials.create(properties.accessKey(), properties.secretKey())))
                .forcePathStyle(properties.pathStyle());
    }

    private static void validateConfigured(StorageProperties properties) {
        List<String> missing = new ArrayList<>();
        requirePresent(properties == null ? null : properties.endpoint(),
                "storage.s3.endpoint", "BFA_STORAGE_S3_ENDPOINT", missing);
        requirePresent(properties == null ? null : properties.region(),
                "storage.s3.region", "BFA_STORAGE_S3_REGION", missing);
        requirePresent(properties == null ? null : properties.bucket(),
                "storage.s3.bucket", "BFA_STORAGE_S3_BUCKET", missing);
        requirePresent(properties == null ? null : properties.accessKey(),
                "storage.s3.access-key", "BFA_STORAGE_S3_ACCESS_KEY", missing);
        requirePresent(properties == null ? null : properties.secretKey(),
                "storage.s3.secret-key", "BFA_STORAGE_S3_SECRET_KEY", missing);
        if (!missing.isEmpty()) {
            throw new IllegalStateException(
                    "Storage S3 no configurado. Faltan las siguientes propiedades requeridas: "
                            + String.join(", ", missing));
        }
    }

    private static void requirePresent(String value, String propertyName, String envVar, List<String> missing) {
        if (value == null || value.isBlank()) {
            missing.add(propertyName + " (" + envVar + ")");
        }
    }
}
