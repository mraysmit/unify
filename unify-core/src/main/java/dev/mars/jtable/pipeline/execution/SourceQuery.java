package dev.mars.jtable.pipeline.execution;

import java.util.*;
import java.util.regex.Pattern;

/**
 * The source driver executes the original text. Accept only a single table projection,
 * predicates against bound values and ordering. A read-only database alone does not
 * prevent a function in a SELECT from accessing files outside the namespace.
 */
public record SourceQuery(String statement, List<Recipe.Parameter> parameters) {
    public SourceQuery {
        parameters = parameters == null ? List.of() : List.copyOf(parameters);
        if (statement == null || statement.length() > 8192 || parameters.size() > 32)
            throw new IllegalArgumentException("Invalid source query");
    }

    public String problem() { return problem(false); }

    String problem(boolean qualified) {
        var syntax = new Syntax(statement);
        if (!syntax.select(qualified)) return "Use SELECT columns FROM table with optional WHERE comparisons to ? and ORDER BY. "
                + "Functions, literals and multiple statements are not supported";
        if (syntax.count != parameters.size()) return "Supply one parameter for each ? in the source query";
        for (int i = 0; i < parameters.size(); i++) {
            try { parameters.get(i).argument(); }
            catch (RuntimeException invalid) { return "Check the value of source parameter " + (i + 1); }
        }
        return null;
    }

    public List<Object> arguments() {
        return parameters.stream().map(Recipe.Parameter::argument).toList();
    }

    private static final class Syntax {
        private static final String NAME = "[a-zA-Z_][a-zA-Z_0-9]{0,127}";
        private static final Pattern IDENTIFIER = Pattern.compile(NAME + "|\"" + NAME + "\"");
        private static final Pattern TOKEN = Pattern.compile(IDENTIFIER + "|<=|>=|<>|!=|[=<>?*,.]");
        private final List<String> tokens = new ArrayList<>();
        private int index, count;

        Syntax(String sql) {
            var scanner = TOKEN.matcher(sql);
            for (int pos = 0; pos < sql.length();) {
                if (" \r\n\t".indexOf(sql.charAt(pos)) >= 0) { pos++; continue; }
                if (!scanner.region(pos, sql.length()).lookingAt()) { tokens.clear(); return; }
                tokens.add(scanner.group());
                pos = scanner.end();
            }
        }

        private boolean take(String word) {
            if (index >= tokens.size() || !word.equalsIgnoreCase(tokens.get(index))) return false;
            index++;
            return true;
        }

        private boolean name() {
            return index < tokens.size() && IDENTIFIER.matcher(tokens.get(index++)).matches();
        }

        boolean select(boolean qualified) {
            if (!take("SELECT")) return false;
            take("DISTINCT");
            if (!take("*")) {
                do {
                    if (!name() || take("AS") && !name()) return false;
                } while (take(","));
            }
            if (!take("FROM") || !name()) return false;
            if (qualified && take(".") && !name()) return false;
            if (take("WHERE")) {
                do {
                    if (!name()) return false;
                    if (take("IS")) {
                        take("NOT");
                        if (!take("NULL")) return false;
                    } else {
                        if (!(take("=") || take("<>") || take("!=") || take(">") || take(">=")
                                || take("<") || take("<=") || take("LIKE")) || !take("?")) return false;
                        count++;
                    }
                } while (take("AND") || take("OR"));
            }
            if (take("ORDER")) {
                if (!take("BY")) return false;
                do {
                    if (!name()) return false;
                    if (!take("ASC")) take("DESC");
                } while (take(","));
            }
            return index == tokens.size();
        }
    }
}
