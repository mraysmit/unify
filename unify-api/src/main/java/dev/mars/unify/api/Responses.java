package dev.mars.unify.api;

import dev.mars.jtable.definitions.Result;
import dev.mars.jtable.host.Configuration.*;
import jakarta.ws.rs.core.Response;

final class Responses {
    private Responses() {}

    static Response send(Result<?> result) {
        return switch (result) {
            case Result.Ok(var value) -> {
                var response = Response.ok(value);
                Long revision = switch (value) {
                    case Draft d -> d.revision();
                    case Structure s -> s.revision();
                    case Preference p -> p.revision();
                    case Version v -> (long) v.version();
                    default -> null;
                };
                if (revision != null) response.tag(revision.toString());
                yield response.build();
            }
            case Result.Denied<?> ignored -> Problem.response(403, "access-denied", "Access denied");
            case Result.Invalid(var issues) -> {
                var issue = issues.getFirst();
                yield Problem.response(issue.code().equals("not-found") ? 404 : 422, issue.code(),
                        issue.message() + " (" + issue.location() + ")", issues);
            }
            case Result.Conflict(var reason, var current) -> {
                boolean stale = reason.equals("stale-revision");
                String message = switch (reason) {
                    case "submission-key-reused" -> "This submission key was used for a different request.";
                    case "not-repeatable" -> "Only a finished execution can be repeated.";
                    case "preview-cancelled" -> "The preview was cancelled. The destination is unchanged.";
                    case "cannot-cancel" -> "Publication has begun or the run has already finished.";
                    case "newer-version" -> "A newer version was saved. Reopen or save a copy.";
                    case "stale-revision" -> "This item changed. Reload before saving.";
                    case "last-administrator" -> "Keep at least one organisation administrator.";
                    case "protected-default" -> "The default namespace is protected.";
                    case "structure-in-use" -> "This item is still in use.";
                    default -> "Name, grant or reference already in use.";
                };
                yield Problem.response(stale ? 412 : 409, reason,
                        current instanceof Number ? message + " Current revision " + current : message);
            }
            case Result.Unavailable<?> ignored -> Problem.response(503, "unavailable", "Configuration unavailable");
        };
    }

    static Response conditional(String etag, java.util.function.LongFunction<Result<?>> work) {
        if (etag == null) return Problem.response(428, "precondition-required", "If-Match required");
        long revision;
        try {
            if (!etag.matches("\"[0-9]+\"")) throw new NumberFormatException();
            revision = Long.parseLong(etag.substring(1, etag.length() - 1));
        } catch (NumberFormatException e) {
            return Problem.response(400, "invalid-revision", "Use a quoted numeric revision");
        }
        return send(work.apply(revision));
    }
}
