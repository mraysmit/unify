package dev.mars.unify.server;

import dev.mars.jtable.core.schema.TableSchema;
import dev.mars.jtable.io.common.stream.*;
import dev.mars.jtable.io.files.records.DocumentRecords;
import dev.mars.jtable.pipeline.execution.CsvPipeline.*;
import dev.mars.jtable.pipeline.execution.Endpoint;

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

/** One GET request. The limit covers connecting, the response headers and the whole body. */
record HttpInput(URI uri, Map<String,String> headers, Authorization authorization, int connect, int limit) {
    static final int MAX = 16 * 1024 * 1024;
    /** Read only when the request is sent. */
    interface Authorization { String header() throws IOException; }
    HttpInput {
        headers = Map.copyOf(headers);
        String host = uri.getHost();
        boolean local = "localhost".equalsIgnoreCase(host) || "127.0.0.1".equals(host) || "[::1]".equals(host);
        if (host == null || uri.getUserInfo() != null || uri.getFragment() != null || connect < 1 || limit < 1
                || !("https".equals(uri.getScheme()) || local && "http".equals(uri.getScheme()))
                || Endpoint.secret(uri.getQuery()))
            throw new IllegalArgumentException("Invalid endpoint");
        var probe = HttpRequest.newBuilder(uri);
        for (var entry : headers.entrySet()) {
            String name = entry.getKey().toLowerCase(Locale.ROOT);
            if (!Endpoint.HTTP_HEADERS.contains(name))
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
        String variable = props.getProperty("credential");
        int timeout = Integer.parseInt(props.getProperty("timeoutMs","5000"));
        if (timeout > 10000 || variable != null && !variable.matches("UNIFY_SECRET_[A-Z0-9_]+"))
            throw new IllegalArgumentException("Invalid endpoint");
        return new HttpInput(URI.create(props.getProperty("url","")), headers, variable == null ? null : () -> {
            String secret = System.getenv(variable);
            if (secret == null || secret.isBlank()) throw new IOException("Missing credential");
            return "Bearer " + secret;
        }, timeout, timeout);
    }

    HttpInput within(int most) {
        return new HttpInput(uri, headers, authorization, Math.min(connect, most), Math.min(limit, most));
    }

    /** Turns a transport failure into an outcome that names no address and repeats nothing from the server. */
    private static IOException refused(Throwable failure) {
        for (var cause = failure; cause != null; cause = cause.getCause()) {
            if (cause instanceof Refused known) return known;
            if (cause instanceof HttpTimeoutException || cause instanceof SocketTimeoutException)
                return new Refused(Reach.TIMED_OUT, "The server did not answer in time");
            if (cause instanceof SSLException)
                return new Refused(Reach.REJECTED, "The TLS handshake or server certificate was not accepted");
            if (cause instanceof UnknownHostException || cause instanceof java.nio.channels.UnresolvedAddressException)
                return new Refused(Reach.UNREACHABLE, "The host name was not found");
        }
        return new Refused(Reach.UNREACHABLE, "The server could not be reached");
    }

    void handshake() throws IOException {
        if (authorization != null) authorization.header();
        boolean tls = uri.getScheme().equals("https");
        try (var socket = tls ? SSLSocketFactory.getDefault().createSocket() : new Socket()) {
            socket.connect(new InetSocketAddress(uri.getHost(), uri.getPort() < 0 ? (tls ? 443 : 80) : uri.getPort()), connect);
            socket.setSoTimeout(limit);
            if (socket instanceof SSLSocket ssl) {
                var params = ssl.getSSLParameters();
                params.setEndpointIdentificationAlgorithm("HTTPS");
                ssl.setSSLParameters(params);
                ssl.startHandshake();
            }
        } catch (IOException e) { throw refused(e); }
    }

    void get(Path temp, Wait wait) throws IOException {
        var builder = HttpRequest.newBuilder(uri).GET().timeout(Duration.ofMillis(limit));
        headers.forEach(builder::header);
        if (authorization != null) builder.header("Authorization", authorization.header());
        try (var client = HttpClient.newBuilder().connectTimeout(Duration.ofMillis(connect)).followRedirects(HttpClient.Redirect.NEVER)
                .version(HttpClient.Version.HTTP_1_1).build()) {
            HttpResponse.BodyHandler<Path> handler = info -> {
                String type = info.headers().firstValue("Content-Type").orElse("").split(";")[0].trim();
                int status = info.statusCode();
                if (status == 401 || status == 403) throw new UncheckedIOException(new Refused(Reach.AUTHENTICATION_FAILED,
                        "The server refused access, with status " + status));
                if (status / 100 != 2) throw new UncheckedIOException(new Refused(Reach.REJECTED,
                        "The server answered with status " + status + (status / 100 == 3 ? ". Redirects are not followed" : "")));
                if (temp != null && (!type.equalsIgnoreCase("application/json")
                        || info.headers().firstValueAsLong("Content-Length").orElse(0) > MAX))
                    throw new UncheckedIOException(new Refused(Reach.REJECTED, "The response is not JSON or is too large"));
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
            boolean done = false;
            long end = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(limit);
            try {
                while (!done) {
                    long left = TimeUnit.NANOSECONDS.toMillis(end - System.nanoTime());
                    if (left <= 0) throw new HttpTimeoutException("Limit reached");
                    try {
                        request.get(Math.min(left, 250), TimeUnit.MILLISECONDS);
                        done = true;
                    } catch (TimeoutException waiting) { wait.check(); }
                }
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new IOException("HTTP interrupted");
            } catch (ExecutionException | HttpTimeoutException e) {
                throw refused(e);
            } finally {
                // Closing the client waits for its requests, so a request that is still running must stop first.
                if (!done) { request.cancel(true); client.shutdownNow(); }
            }
        }
    }

    RecordSource stage(Path dir, Connector settings, TableSchema schema, Wait wait) throws IOException {
        Path temp = Files.createTempFile(dir, ".unify-http-", ".partial");
        try {
            get(temp, wait);
            var source = DocumentRecords.open(Files.newBufferedReader(temp), settings, schema, 128);
            return new RecordSource() {
                public TableSchema schema() { return source.schema(); }
                public int skipped() { return source.skipped(); }
                public int position() { return source.position(); }
                public dev.mars.jtable.core.schema.RecordBatch nextBatch() throws IOException { return source.nextBatch(); }
                public void close() throws IOException {
                    try { source.close(); } finally { Files.deleteIfExists(temp); }
                }
            };
        } catch (Exception e) { Files.deleteIfExists(temp); throw e; }
    }
}
