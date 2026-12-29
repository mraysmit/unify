package dev.mars.unify.server;

import io.quarkus.logging.LoggingFilter;

import java.util.logging.Filter;
import java.util.logging.LogRecord;

/** Signature verification errors from the provider can include the entire signed token. */
@LoggingFilter(name = "oidc-verification")
public final class OidcLogFilter implements Filter {
    @Override public boolean isLoggable(LogRecord record) {
        if ("io.quarkus.oidc.runtime.OidcProvider".equals(record.getLoggerName())
                && record.getMessage() != null && record.getMessage().startsWith("Verification of the token")) {
            record.setMessage("Access token verification failed");
            record.setParameters(null);
            record.setThrown(null);
        }
        return true;
    }
}
