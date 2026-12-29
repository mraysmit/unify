package dev.mars.unify.server;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import tools.jackson.databind.ObjectMapper;

import java.io.IOException;
import java.math.BigInteger;
import java.net.InetSocketAddress;
import java.net.URLDecoder;
import java.security.*;
import java.security.interfaces.RSAPublicKey;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

import static java.nio.charset.StandardCharsets.UTF_8;

/** Loopback OIDC fixture for both the browser code exchange and Quarkus signature validation. */
final class LocalIssuer implements AutoCloseable {
    private static final ObjectMapper JSON = new ObjectMapper();
    private final HttpServer server;
    private record SigningKey(String id, KeyPair pair) {}
    private volatile SigningKey current;

    void rotate(String id) throws GeneralSecurityException {
        current = new SigningKey(id, KeyPairGenerator.getInstance("RSA").generateKeyPair());
    }
    private final Map<String, String> challenges = new ConcurrentHashMap<>();
    final String issuer;
    volatile boolean keysRequested;
    volatile String callback;
    volatile List<String> browserGroups = List.of("administrators");

    LocalIssuer() throws Exception {
        rotate("test");
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        issuer = "http://127.0.0.1:" + server.getAddress().getPort();
        server.createContext("/.well-known/openid-configuration", e -> json(e, Map.of(
                "issuer", issuer, "jwks_uri", issuer + "/keys", "authorization_endpoint", issuer + "/authorize",
                "token_endpoint", issuer + "/token", "code_challenge_methods_supported", List.of("S256"))));
        server.createContext("/keys", e -> {
            var key = current;
            var rsa = (RSAPublicKey) key.pair().getPublic();
            keysRequested = true;
            json(e, Map.of("keys", List.of(Map.of("kty", "RSA", "alg", "RS256",
                "use", "sig", "kid", key.id(), "n", unsigned(rsa.getModulus()), "e", unsigned(rsa.getPublicExponent())))));
        });
        server.createContext("/authorize", this::authorize);
        server.createContext("/token", this::exchange);
        server.start();
    }

    private void authorize(HttpExchange e) throws IOException {
        var query = parse(e.getRequestURI().getRawQuery());
        if (!"S256".equals(query.get("code_challenge_method")) || !"code".equals(query.get("response_type"))
                || !"browser".equals(query.get("client_id")) || !callback.equals(query.get("redirect_uri"))) {
            reject(e);
            return;
        }
        var code = UUID.randomUUID().toString();
        challenges.put(code, query.get("code_challenge"));
        e.getResponseHeaders().add("Location", callback + "?code=" + code + "&state=" + query.get("state"));
        e.sendResponseHeaders(302, -1);
        e.close();
    }

    private void exchange(HttpExchange e) throws IOException {
        var form = parse(new String(e.getRequestBody().readAllBytes(), UTF_8));
        try {
            var proof = encode(MessageDigest.getInstance("SHA-256").digest(form.get("code_verifier").getBytes(UTF_8)));
            if (!proof.equals(challenges.remove(form.get("code"))) || !callback.equals(form.get("redirect_uri"))
                    || !"authorization_code".equals(form.get("grant_type")) || !"browser".equals(form.get("client_id"))) {
                reject(e);
                return;
            }
            json(e, Map.of("access_token", jwt("unify", browserGroups, 120, issuer), "token_type", "Bearer",
                    "id_token", jwt("browser", false, 120), "expires_in", 120));
        } catch (GeneralSecurityException ex) {
            throw new IOException(ex);
        }
    }

    String jwt(String audience, boolean granted, int seconds) throws GeneralSecurityException {
        return jwt(audience, granted ? List.of("administrators") : List.of(), seconds, issuer);
    }

    String jwt(String audience, List<String> groups, int seconds, String issuingAuthority) throws GeneralSecurityException {
        return jwt(audience,groups,seconds,issuingAuthority,"u1",0);
    }

    String jwt(String audience, List<String> groups, int seconds, String issuingAuthority,
               String subject, long notBefore) throws GeneralSecurityException {
        var now = Instant.now().getEpochSecond();
        var key = current;
        var header = Map.of("alg", "RS256", "typ", "JWT", "kid", key.id());
        var claims = new HashMap<String,Object>(Map.of("sub", subject, "name", "Alex", "iss", issuingAuthority, "aud", audience,
                "iat", now - 300, "exp", now + seconds, "groups", groups));
        if (notBefore > 0) claims.put("nbf",notBefore);
        var content = encode(JSON.writeValueAsBytes(header)) + "." + encode(JSON.writeValueAsBytes(claims));
        var signer = Signature.getInstance("SHA256withRSA");
        signer.initSign(key.pair().getPrivate());
        signer.update(content.getBytes(UTF_8));
        return content + "." + encode(signer.sign());
    }

    private static String unsigned(BigInteger number) {
        byte[] bytes = number.toByteArray();
        return encode(bytes[0] == 0 ? Arrays.copyOfRange(bytes, 1, bytes.length) : bytes);
    }

    private static String encode(byte[] bytes) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private static Map<String, String> parse(String body) {
        var values = new HashMap<String, String>();
        for (String pair : body.split("&")) {
            String[] parts = pair.split("=", 2);
            values.put(parts[0], URLDecoder.decode(parts[1], UTF_8));
        }
        return values;
    }

    private static void reject(HttpExchange e) throws IOException {
        e.sendResponseHeaders(400, -1);
        e.close();
    }

    private static void json(HttpExchange e, Object data) throws IOException {
        var body = JSON.writeValueAsBytes(data);
        e.getResponseHeaders().add("Content-Type", "application/json");
        e.getResponseHeaders().add("Access-Control-Allow-Origin", "*");
        e.sendResponseHeaders(200, body.length);
        try (var out = e.getResponseBody()) {
            out.write(body);
        }
    }

    @Override public void close() { server.stop(0); }
}
