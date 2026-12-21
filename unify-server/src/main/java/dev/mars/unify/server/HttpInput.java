package dev.mars.unify.server;

import dev.mars.jtable.core.schema.TableSchema;
import dev.mars.jtable.io.common.stream.*;
import dev.mars.jtable.io.files.records.DocumentRecords;

import javax.net.ssl.*;
import java.io.*;
import java.net.*;
import java.net.http.*;
import java.nio.ByteBuffer;
import java.nio.file.*;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.Flow.Subscription;

/** Endpoints are supplied by the deployment. A UI request can only identify a pinned provider. */
record HttpInput(URI uri, Map<String,String> headers, String credential, int timeout) {
    static final int MAX = 16 * 1024 * 1024;
    HttpInput {
        headers = Map.copyOf(headers);
        String host = uri.getHost();
        boolean local = "localhost".equalsIgnoreCase(host) || "127.0.0.1".equals(host) || "[::1]".equals(host);
        if (host == null || uri.getUserInfo() != null || uri.getFragment() != null || timeout < 1 || timeout > 10000
                || !("https".equals(uri.getScheme()) || local && "http".equals(uri.getScheme()))
                || uri.getQuery() != null && uri.getQuery().matches("(?is).*(token|key|password|secret|signature|credential).*")
                || credential != null && !credential.matches("UNIFY_SECRET_[A-Z0-9_]+"))
            throw new IllegalArgumentException("Invalid endpoint");
        var probe = HttpRequest.newBuilder(uri);
        for (var entry : headers.entrySet()) {
            String name = entry.getKey().toLowerCase(Locale.ROOT);
            if (!Set.of("accept","accept-language","user-agent","x-request-id").contains(name))
                throw new IllegalArgumentException("Unsupported header");
            probe.header(entry.getKey(),entry.getValue());
        }
    }

    static HttpInput settings(Properties props) {
        var headers = new TreeMap<String,String>(String.CASE_INSENSITIVE_ORDER);
        for (var name : props.stringPropertyNames()) {
            if (name.startsWith("header.")) {
                if (headers.put(name.substring(7),props.getProperty(name)) != null)
                    throw new IllegalArgumentException("Duplicate header");
            } else if (!Set.of("url","credential","timeoutMs").contains(name))
                throw new IllegalArgumentException("Unexpected HTTP setting");
        }
        return new HttpInput(URI.create(props.getProperty("url","")), headers, props.getProperty("credential"),
                Integer.parseInt(props.getProperty("timeoutMs","5000")));
    }

    void handshake() throws IOException {
        boolean tls = uri.getScheme().equals("https");
        try (var socket = tls ? SSLSocketFactory.getDefault().createSocket() : new Socket()) {
            socket.connect(new InetSocketAddress(uri.getHost(), uri.getPort() < 0 ? (tls ? 443 : 80) : uri.getPort()), timeout);
            socket.setSoTimeout(timeout);
            if (socket instanceof SSLSocket ssl) {
                var params = ssl.getSSLParameters();
                params.setEndpointIdentificationAlgorithm("HTTPS");
                ssl.setSSLParameters(params);
                ssl.startHandshake();
            }
        }
    }

    void get(Path temp) throws IOException {
        Duration limit = Duration.ofMillis(timeout);
        var builder = HttpRequest.newBuilder(uri).GET().timeout(limit);
        headers.forEach(builder::header);
        if (credential != null) {
            String secret = System.getenv(credential);
            if (secret == null || secret.isBlank()) throw new IOException("Missing credential");
            builder.header("Authorization", "Bearer " + secret);
        }
        try (var client = HttpClient.newBuilder().connectTimeout(limit).followRedirects(HttpClient.Redirect.NEVER)
                .version(HttpClient.Version.HTTP_1_1).build()) {
            HttpResponse.BodyHandler<Path> handler = info -> {
                String type = info.headers().firstValue("Content-Type").orElse("").split(";")[0].trim();
                if (info.statusCode() / 100 != 2 || temp != null && (!type.equalsIgnoreCase("application/json")
                        || info.headers().firstValueAsLong("Content-Length").orElse(0) > MAX))
                    throw new IllegalArgumentException("Response rejected");
                if (temp == null) return new HttpResponse.BodySubscriber<>() {
                    final CompletableFuture<Path> done = new CompletableFuture<>();
                    public CompletionStage<Path> getBody() { return done; }
                    public void onSubscribe(Subscription sub) { done.complete(null); sub.cancel(); }
                    public void onNext(List<ByteBuffer> buffers) {}
                    public void onError(Throwable e) { done.completeExceptionally(e); }
                    public void onComplete() { done.complete(null); }
                };
                return new HttpResponse.BodySubscriber<>() {
                    final HttpResponse.BodySubscriber<Path> sink = HttpResponse.BodySubscribers.ofFile(temp);
                    Subscription subscription;
                    long bytes;
                    public CompletionStage<Path> getBody() { return sink.getBody(); }
                    public void onSubscribe(Subscription s) { subscription = s; sink.onSubscribe(s); }
                    public void onNext(List<ByteBuffer> buffers) {
                        for (var chunk : buffers) bytes += chunk.remaining();
                        if (bytes > MAX) { subscription.cancel(); sink.onError(new IOException("Response too large")); }
                        else sink.onNext(buffers);
                    }
                    public void onError(Throwable t) { sink.onError(t); }
                    public void onComplete() { sink.onComplete(); }
                };
            };
            var request = client.sendAsync(builder.build(), handler);
            try { request.get(timeout, TimeUnit.MILLISECONDS); }
            catch (InterruptedException e) {
                request.cancel(true);
                Thread.currentThread().interrupt();
                throw new IOException("HTTP interrupted");
            } catch (ExecutionException | TimeoutException e) {
                request.cancel(true);
                throw new IOException("HTTP request failed");
            }
        }
    }

    RecordSource stage(Path dir, Connector settings, TableSchema schema) throws IOException {
        Path temp = Files.createTempFile(dir, ".unify-http-", ".partial");
        try {
            get(temp);
            var source = DocumentRecords.open(Files.newBufferedReader(temp), settings, schema, 128);
            return new RecordSource() {
                public TableSchema schema() { return source.schema(); }
                public int skipped() { return source.skipped(); }
                public dev.mars.jtable.core.schema.RecordBatch nextBatch() throws IOException { return source.nextBatch(); }
                public void close() throws IOException {
                    try { source.close(); } finally { Files.deleteIfExists(temp); }
                }
            };
        } catch (Exception e) { Files.deleteIfExists(temp); throw e; }
    }
}
