package com.uam.psychoform.storage;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.time.Duration;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;

class S3ObjectStorageServiceTest {
    private static final String ACCESS_KEY = "test-access-key";
    private static final String SECRET_KEY = "test-secret-key";

    @Test
    void constructionFailsWhenAllPropertiesAreBlank() {
        StorageProperties properties = new StorageProperties(" ", "", null, "  ", "", true, true);

        assertThatThrownBy(() -> new S3ObjectStorageService(properties))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("storage.s3.endpoint")
                .hasMessageContaining("BFA_STORAGE_S3_ENDPOINT")
                .hasMessageContaining("storage.s3.region")
                .hasMessageContaining("BFA_STORAGE_S3_REGION")
                .hasMessageContaining("storage.s3.bucket")
                .hasMessageContaining("BFA_STORAGE_S3_BUCKET")
                .hasMessageContaining("storage.s3.access-key")
                .hasMessageContaining("BFA_STORAGE_S3_ACCESS_KEY")
                .hasMessageContaining("storage.s3.secret-key")
                .hasMessageContaining("BFA_STORAGE_S3_SECRET_KEY");
    }

    @Test
    void constructionFailsListingOnlyMissingProperties() {
        StorageProperties properties = new StorageProperties(
                "http://127.0.0.1:54321/storage/v1/s3",
                "local",
                "images",
                "",
                "  ",
                true,
                true);

        assertThatThrownBy(() -> new S3ObjectStorageService(properties))
                .isInstanceOf(IllegalStateException.class)
                .satisfies(ex -> {
                    assertThat(ex.getMessage())
                            .contains("storage.s3.access-key (BFA_STORAGE_S3_ACCESS_KEY)")
                            .contains("storage.s3.secret-key (BFA_STORAGE_S3_SECRET_KEY)")
                            .doesNotContain("storage.s3.endpoint")
                            .doesNotContain("storage.s3.region")
                            .doesNotContain("storage.s3.bucket");
                });
    }

    @Test
    void constructionFailsWhenPropertiesObjectIsNull() {
        assertThatThrownBy(() -> new S3ObjectStorageService(null))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("BFA_STORAGE_S3_ENDPOINT")
                .hasMessageContaining("BFA_STORAGE_S3_SECRET_KEY");
    }

    @Test
    void constructionSucceedsWhenAllRequiredPropertiesArePresent() {
        StorageProperties properties = new StorageProperties(
                "http://127.0.0.1:54321/storage/v1/s3",
                "local",
                "images",
                ACCESS_KEY,
                SECRET_KEY,
                true,
                false);

        assertThatCode(() -> new S3ObjectStorageService(properties)).doesNotThrowAnyException();
    }

    @Test
    void verifyOnStartupFailsFastWhenEndpointIsUnreachable() {
        String endpoint = "http://127.0.0.1:1";
        StorageProperties properties = new StorageProperties(
                endpoint,
                "local",
                "images",
                ACCESS_KEY,
                SECRET_KEY,
                true,
                true,
                Duration.ofSeconds(2));
        S3ObjectStorageService service = new S3ObjectStorageService(properties);

        long startNanos = System.nanoTime();
        assertThatThrownBy(service::verifyBucketAccessOnStartup)
                .isInstanceOf(IllegalStateException.class)
                .satisfies(ex -> assertThat(ex.getMessage())
                        .contains(endpoint)
                        .contains("images")
                        .contains("BFA_STORAGE_S3_*")
                        .contains("./dev.sh up")
                        .doesNotContain(ACCESS_KEY)
                        .doesNotContain(SECRET_KEY));
        Duration elapsed = Duration.ofNanos(System.nanoTime() - startNanos);
        assertThat(elapsed).isLessThan(Duration.ofSeconds(3));
    }

    @Test
    void verifyOnStartupSkipsConnectionWhenDisabled() throws IOException {
        AtomicInteger hits = new AtomicInteger();
        HttpServer server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/", exchange -> {
            hits.incrementAndGet();
            exchange.sendResponseHeaders(500, -1);
            exchange.close();
        });
        server.start();
        try {
            String endpoint = "http://127.0.0.1:" + server.getAddress().getPort();
            StorageProperties properties = new StorageProperties(
                    endpoint,
                    "local",
                    "images",
                    ACCESS_KEY,
                    SECRET_KEY,
                    true,
                    false);
            S3ObjectStorageService service = new S3ObjectStorageService(properties);

            assertThatCode(service::verifyBucketAccessOnStartup).doesNotThrowAnyException();
            assertThat(hits.get()).isZero();
        } finally {
            server.stop(0);
        }
    }

    @Test
    void verifyOnStartupSucceedsWhenBucketIsAccessible() throws IOException {
        AtomicReference<String> method = new AtomicReference<>();
        AtomicReference<String> path = new AtomicReference<>();
        HttpServer server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/", exchange -> {
            method.set(exchange.getRequestMethod());
            path.set(exchange.getRequestURI().getPath());
            exchange.sendResponseHeaders(200, -1);
            exchange.close();
        });
        server.start();
        try {
            String endpoint = "http://127.0.0.1:" + server.getAddress().getPort();
            StorageProperties properties = new StorageProperties(
                    endpoint,
                    "local",
                    "images",
                    ACCESS_KEY,
                    SECRET_KEY,
                    true,
                    true,
                    Duration.ofSeconds(2));
            S3ObjectStorageService service = new S3ObjectStorageService(properties);

            assertThatCode(service::verifyBucketAccessOnStartup).doesNotThrowAnyException();
            assertThat(method.get()).isEqualTo("HEAD");
            assertThat(path.get()).isEqualTo("/images");
        } finally {
            server.stop(0);
        }
    }

    @Test
    void verifyOnStartupFailsWhenBucketReturnsForbiddenOrNotFound() throws IOException {
        HttpServer server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/", exchange -> {
            exchange.sendResponseHeaders(403, -1);
            exchange.close();
        });
        server.start();
        try {
            String endpoint = "http://127.0.0.1:" + server.getAddress().getPort();
            StorageProperties properties = new StorageProperties(
                    endpoint,
                    "local",
                    "images",
                    ACCESS_KEY,
                    SECRET_KEY,
                    true,
                    true,
                    Duration.ofSeconds(2));
            S3ObjectStorageService service = new S3ObjectStorageService(properties);

            assertThatThrownBy(service::verifyBucketAccessOnStartup)
                    .isInstanceOf(IllegalStateException.class)
                    .satisfies(ex -> assertThat(ex.getMessage())
                            .contains(endpoint)
                            .contains("images")
                            .contains("BFA_STORAGE_S3_*")
                            .contains("./dev.sh up")
                            .doesNotContain(ACCESS_KEY)
                            .doesNotContain(SECRET_KEY));
        } finally {
            server.stop(0);
        }
    }

    @Test
    void verifyOnStartupFailsWithinConfiguredTimeoutWhenEndpointHangs() throws IOException {
        CountDownLatch releaseServer = new CountDownLatch(1);
        try (ServerSocket serverSocket = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
            Thread acceptor = new Thread(() -> {
                try (Socket ignored = serverSocket.accept()) {
                    releaseServer.await(5, TimeUnit.SECONDS);
                } catch (Exception ignored) {
                }
            });
            acceptor.setDaemon(true);
            acceptor.start();

            String endpoint = "http://127.0.0.1:" + serverSocket.getLocalPort();
            StorageProperties properties = new StorageProperties(
                    endpoint,
                    "local",
                    "images",
                    ACCESS_KEY,
                    SECRET_KEY,
                    true,
                    true,
                    Duration.ofMillis(300));
            S3ObjectStorageService service = new S3ObjectStorageService(properties);

            long startNanos = System.nanoTime();
            assertThatThrownBy(service::verifyBucketAccessOnStartup)
                    .isInstanceOf(IllegalStateException.class)
                    .satisfies(ex -> assertThat(ex.getMessage())
                            .contains(endpoint)
                            .contains("images")
                            .contains("BFA_STORAGE_S3_*")
                            .contains("./dev.sh up")
                            .doesNotContain(ACCESS_KEY)
                            .doesNotContain(SECRET_KEY));
            Duration elapsed = Duration.ofNanos(System.nanoTime() - startNanos);
            assertThat(elapsed).isLessThan(Duration.ofSeconds(3));
        } finally {
            releaseServer.countDown();
        }
    }

    @Test
    void springContextFailsToStartWhenVerifyOnStartupIsEnabledAndEndpointIsUnreachable() {
        new ApplicationContextRunner()
                .withUserConfiguration(StorageConfiguration.class, S3ObjectStorageService.class)
                .withPropertyValues(
                        "storage.s3.endpoint=http://127.0.0.1:1",
                        "storage.s3.region=local",
                        "storage.s3.bucket=images",
                        "storage.s3.access-key=" + ACCESS_KEY,
                        "storage.s3.secret-key=" + SECRET_KEY,
                        "storage.s3.path-style=true",
                        "storage.s3.verify-on-startup=true",
                        "storage.s3.startup-timeout=2s")
                .run(context -> {
                    assertThat(context).hasFailed();
                    assertThat(context.getStartupFailure())
                            .hasCauseInstanceOf(IllegalStateException.class);
                    assertThat(context.getStartupFailure().getCause())
                            .isInstanceOf(IllegalStateException.class)
                            .hasMessageContaining("http://127.0.0.1:1")
                            .hasMessageContaining("images")
                            .hasMessageContaining("BFA_STORAGE_S3_*")
                            .hasMessageContaining("./dev.sh up");
                });
    }

    @Test
    void springContextStartsWhenVerifyOnStartupIsDisabled() {
        new ApplicationContextRunner()
                .withUserConfiguration(StorageConfiguration.class, S3ObjectStorageService.class)
                .withPropertyValues(
                        "storage.s3.endpoint=http://127.0.0.1:1",
                        "storage.s3.region=local",
                        "storage.s3.bucket=images",
                        "storage.s3.access-key=" + ACCESS_KEY,
                        "storage.s3.secret-key=" + SECRET_KEY,
                        "storage.s3.path-style=true",
                        "storage.s3.verify-on-startup=false")
                .run(context -> {
                    assertThat(context).hasNotFailed();
                    assertThat(context).hasSingleBean(S3ObjectStorageService.class);
                });
    }
}
