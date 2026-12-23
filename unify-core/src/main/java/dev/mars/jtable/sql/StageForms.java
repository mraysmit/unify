package dev.mars.jtable.sql;

import dev.mars.jtable.core.schema.*;
import dev.mars.jtable.sql.PortableSql.QueryProblem;
import org.apache.calcite.sql.*;
import org.apache.calcite.sql.fun.SqlTrimFunction;
import org.apache.calcite.sql.util.SqlShuttle;

import java.util.*;
import java.util.stream.Collectors;

/**
 * An editable view of one stage. The statement stays the saved definition. A statement opens as a form only
 * when writing the form back produces the same relational plan, so looking at a stage cannot change it.
 */
public final class StageForms {
    private StageForms() {}

    /** PROJECTION covers transformation and output stages. */
    public enum Shape { PROJECTION, VALIDATION, JOIN }
    public enum JoinType { INNER, LEFT, RIGHT, FULL }
    public enum Operator { TRIM, LOWER, UPPER, EMPTY_TO_NULL, TO_DOUBLE, DEFAULT }
    public enum Check { REQUIRED, NOT_EMPTY, MIN, MAX, MIN_LENGTH, MAX_LENGTH, ONE_OF, EXPRESSION }

    public record Operation(Operator kind, String value) {}
    /** A source column with ordered operations, or an expression when {@code column} is null. */
    public record FormField(String name, String input, String column, List<Operation> operations, String expression) {
        public FormField { operations = operations == null ? List.of() : List.copyOf(operations); }
    }
    /** A null value passes every check except REQUIRED. EXPRESSION keeps its text as the only value and must be true. */
    public record Rule(Check kind, String column, List<String> values) {
        public Rule { values = values == null ? List.of() : List.copyOf(values); }
    }
    public record Key(String left, String right) {}
    /** Null fields pass every column through. A join without fields asks for the suggested names. */
    public record Form(JoinType join, String left, String right, List<Key> keys, List<FormField> fields, List<Rule> rules,
                       String filter, String order) {
        public Form {
            keys = keys == null ? List.of() : List.copyOf(keys);
            rules = rules == null ? List.of() : List.copyOf(rules);
            fields = fields == null ? null : List.copyOf(fields);
            if (keys.size() > 16 || rules.size() > 128 || fields != null && fields.size() > 128)
                throw new QueryProblem("Too many fields, keys or rules");
        }
    }

    private static QueryProblem problem(String message) { return new QueryProblem(message); }
    private static final class Unrepresentable extends RuntimeException {
        Unrepresentable() { super(null, null, false, false); }
    }
    private static void need(boolean supported) { if (!supported) throw new Unrepresentable(); }

    /** The form for a statement, or null when only SQL can express it. */
    public static Form read(Shape shape, Map<String, TableSchema> inputs, String sql) {
        var plan = PortableSql.compile(inputs, sql, List.of());
        if (plan.traits().aggregate()) return null;
        String original = plan.digest();
        try {
            var form = new Reader(shape, inputs).form(PortableSql.parse(sql));
            return PortableSql.compile(inputs, write(shape, inputs, form), List.of()).digest().equals(original) ? form : null;
        } catch (Unrepresentable | IllegalArgumentException unsupported) { return null; }
    }

    private record Reader(Shape shape, Map<String, TableSchema> inputs, Map<String, String> ranges) {
        Reader(Shape shape, Map<String, TableSchema> inputs) { this(shape, inputs, new LinkedHashMap<>()); }

        Form form(SqlNode query) {
            String order = null;
            SqlNodeList sorting = null;
            if (query instanceof SqlOrderBy sort) {
                need(sort.offset == null && sort.fetch == null);
                sorting = sort.orderList;
                query = sort.query;
            }
            need(query instanceof SqlSelect);
            var select = (SqlSelect) query;
            need(!select.isDistinct() && select.getGroup() == null && select.getHaving() == null
                    && select.getWindowList().isEmpty() && select.getQualify() == null && select.getFrom() != null);
            JoinType type = null;
            String left = null, right = null;
            List<Key> keys = List.of();
            if (shape == Shape.JOIN) {
                need(select.getFrom() instanceof SqlJoin);
                var join = (SqlJoin) select.getFrom();
                need(!join.isNatural() && join.getConditionType() == JoinConditionType.ON && join.getCondition() != null);
                type = switch (join.getJoinType()) {
                    case INNER -> JoinType.INNER;
                    case LEFT -> JoinType.LEFT;
                    case RIGHT -> JoinType.RIGHT;
                    case FULL -> JoinType.FULL;
                    default -> throw new Unrepresentable();
                };
                left = table(join.getLeft());
                right = table(join.getRight());
                need(!left.equals(right));
                keys = new ArrayList<>();
                for (var pair : terms(join.getCondition())) {
                    need(pair instanceof SqlCall call && call.getKind() == SqlKind.EQUALS);
                    var a = column(((SqlCall) pair).operand(0));
                    var b = column(((SqlCall) pair).operand(1));
                    need(a != null && b != null && a[0].equals(left) && b[0].equals(right));
                    keys.add(new Key(a[1], b[1]));
                }
            } else table(select.getFrom());
            if (sorting != null) order = sorting.stream().map(item -> PortableSql.text(local(item, false)))
                    .collect(Collectors.joining(", "));
            var where = select.getWhere();
            if (shape == Shape.VALIDATION) {
                need(order == null && where != null && all(select.getSelectList()));
                var rules = new ArrayList<Rule>();
                for (var term : terms(where)) if (!PortableSql.text(term).equals("1 = 1")) rules.add(rule(term));
                return new Form(null, null, null, null, null, rules, null, null);
            }
            var fields = shape == Shape.PROJECTION && all(select.getSelectList()) ? null : fields(select.getSelectList());
            return new Form(type, left, right, keys, fields, null, where == null ? null : PortableSql.text(local(where, true)), order);
        }

        private static boolean all(SqlNodeList items) {
            return items.size() == 1 && items.get(0) instanceof SqlIdentifier id && id.isStar();
        }

        private String table(SqlNode node) {
            String alias = null;
            if (node instanceof SqlCall as && as.getKind() == SqlKind.AS) {
                need(as.operandCount() == 2);
                alias = ((SqlIdentifier) as.operand(1)).getSimple();
                node = as.operand(0);
            }
            need(node instanceof SqlIdentifier id && id.isSimple() && inputs.containsKey(id.getSimple()));
            String input = ((SqlIdentifier) node).getSimple();
            ranges.put(alias == null ? input : alias, input);
            return input;
        }

        private static List<SqlNode> terms(SqlNode node) {
            if (!(node instanceof SqlCall call) || call.getKind() != SqlKind.AND) return List.of(node);
            var result = new ArrayList<SqlNode>();
            for (var operand : call.getOperandList()) result.addAll(terms(operand));
            return result;
        }

        private List<FormField> fields(SqlNodeList items) {
            var result = new ArrayList<FormField>();
            for (var item : items) {
                if (item instanceof SqlIdentifier id && id.isStar()) {
                    for (var range : ranges.entrySet()) if (id.names.size() == 1 || id.names.getFirst().equals(range.getKey()))
                        for (var c : inputs.get(range.getValue()).columns())
                            result.add(new FormField(c.name(), range.getValue(), c.name(), null, null));
                    continue;
                }
                String name;
                if (item instanceof SqlCall as && as.getKind() == SqlKind.AS) {
                    name = ((SqlIdentifier) as.operand(1)).getSimple();
                    item = as.operand(0);
                } else {
                    need(item instanceof SqlIdentifier);
                    name = ((SqlIdentifier) item).names.getLast();
                }
                result.add(field(name, item));
            }
            return result;
        }

        private FormField field(String name, SqlNode value) {
            var operations = new ArrayDeque<Operation>();
            var current = value;
            while (current instanceof SqlCall call) {
                var step = operation(call);
                if (step == null) break;
                operations.addFirst(step);
                current = call.operand(step.kind() == Operator.TRIM ? 2 : 0);
            }
            var source = column(current);
            return source != null ? new FormField(name, source[0], source[1], List.copyOf(operations), null)
                    : new FormField(name, null, null, null, PortableSql.text(local(value, true)));
        }

        private static Operation operation(SqlCall call) {
            String function = call.getOperator().getName().toUpperCase(Locale.ROOT);
            return switch (function) {
                case "TRIM" -> call.operandCount() == 3 && call.operand(0) instanceof SqlLiteral side
                        && side.getValue() == SqlTrimFunction.Flag.BOTH && " ".equals(literal(call.operand(1)))
                        ? new Operation(Operator.TRIM, null) : null;
                case "LOWER" -> new Operation(Operator.LOWER, null);
                case "UPPER" -> new Operation(Operator.UPPER, null);
                case "NULLIF" -> "".equals(literal(call.operand(1))) ? new Operation(Operator.EMPTY_TO_NULL, null) : null;
                case "CAST" -> PortableSql.text(call.operand(1)).equals("DOUBLE") ? new Operation(Operator.TO_DOUBLE, null) : null;
                case "COALESCE" -> call.operandCount() == 2 && literal(call.operand(1)) != null
                        ? new Operation(Operator.DEFAULT, literal(call.operand(1))) : null;
                default -> null;
            };
        }

        private Rule rule(SqlNode node) {
            var expression = new Rule(Check.EXPRESSION, null, List.of(PortableSql.text(local(node, true))));
            boolean optional = false;
            var check = node;
            if (node instanceof SqlCall or && or.getKind() == SqlKind.OR && or.operandCount() == 2
                    && or.operand(0) instanceof SqlCall absent && absent.getKind() == SqlKind.IS_NULL) {
                optional = true;
                check = or.operand(1);
                var guard = column(absent.operand(0));
                if (guard == null || !(check instanceof SqlCall call) || !Arrays.equals(guard, subject(call))) return expression;
            }
            if (!(check instanceof SqlCall call)) return expression;
            var source = subject(call);
            if (source == null) return expression;
            String name = source[1];
            if (call.getKind() == SqlKind.IS_NOT_NULL) return optional ? expression : new Rule(Check.REQUIRED, name, null);
            // A plain comparison also rejects nulls. Keep that meaning by leaving it as an expression.
            if (optional != inputs.get(source[0]).column(position(inputs.get(source[0]), name)).nullable()) return expression;
            if (call.getKind() == SqlKind.IN && call.operand(1) instanceof SqlNodeList list) {
                var values = list.stream().map(Reader::literal).toList();
                return values.contains(null) ? expression : new Rule(Check.ONE_OF, name, values);
            }
            String value = call.operandCount() == 2 ? literal(call.operand(1)) : null;
            if (value == null) return expression;
            boolean length = !(call.operand(0) instanceof SqlIdentifier);
            var kind = switch (call.getKind()) {
                case GREATER_THAN_OR_EQUAL -> length ? Check.MIN_LENGTH : Check.MIN;
                case LESS_THAN_OR_EQUAL -> length ? Check.MAX_LENGTH : Check.MAX;
                case NOT_EQUALS -> !length && value.isEmpty() ? Check.NOT_EMPTY : null;
                default -> null;
            };
            return kind == null ? expression : new Rule(kind, name, kind == Check.NOT_EMPTY ? null : List.of(value));
        }

        /** The column that a check examines, directly or by its length. */
        private String[] subject(SqlCall call) {
            SqlNode operand = call.operand(0);
            if (operand instanceof SqlCall length && Set.of("CHAR_LENGTH", "CHARACTER_LENGTH")
                    .contains(length.getOperator().getName().toUpperCase(Locale.ROOT))) operand = length.operand(0);
            return column(operand);
        }

        private String[] column(SqlNode node) {
            if (!(node instanceof SqlIdentifier id) || id.isStar() || id.names.size() > 2) return null;
            String name = id.names.getLast();
            var owners = ranges.entrySet().stream()
                    .filter(r -> id.isSimple() || r.getKey().equals(id.names.getFirst()))
                    .map(Map.Entry::getValue).filter(input -> position(inputs.get(input), name) >= 0).toList();
            return owners.size() == 1 ? new String[]{owners.getFirst(), name} : null;
        }

        /** Replace local range names. A simple name in ORDER BY can refer to the result, so it stays as written. */
        private SqlNode local(SqlNode node, boolean qualify) {
            return node.accept(new SqlShuttle() {
                @Override public SqlNode visit(SqlIdentifier id) {
                    var source = id.isSimple() && !qualify ? null : column(id);
                    if (source == null) return id;
                    return new SqlIdentifier(shape == Shape.JOIN ? List.of(source) : List.of(source[1]), id.getParserPosition());
                }
                @Override public SqlNode visit(SqlCall call) {
                    need(!call.getKind().belongsTo(SqlKind.QUERY));
                    return super.visit(call);
                }
            });
        }

        private static String literal(SqlNode node) {
            if (node instanceof SqlCall minus && minus.getKind() == SqlKind.MINUS_PREFIX && minus.operand(0) instanceof SqlNumericLiteral n)
                return "-" + n.toValue();
            if (!(node instanceof SqlLiteral value) || value.getValue() == null) return null;
            return switch (value) {
                case SqlCharStringLiteral text -> text.getValueAs(String.class);
                case SqlNumericLiteral number -> number.toValue();
                default -> value.getValue() instanceof Boolean flag ? flag.toString() : null;
            };
        }
    }

    private static int position(TableSchema schema, String name) {
        for (int i = 0; i < schema.size(); i++) if (schema.column(i).name().equals(name)) return i;
        return -1;
    }

    /** The statement for a form. A {@link QueryProblem} names the field or rule to correct. */
    public static String write(Shape shape, Map<String, TableSchema> inputs, Form form) {
        if (shape == Shape.JOIN) return new Writer(inputs, form.left(), form.right()).join(form);
        if (inputs.size() != 1) throw problem("Choose one input for this stage");
        var writer = new Writer(inputs, inputs.keySet().iterator().next(), null);
        return shape == Shape.VALIDATION ? writer.validation(form) : writer.projection(form);
    }

    /** Every field from both inputs. A repeated right-hand name gets a visible prefix that the author can change. */
    public static List<FormField> suggest(Map<String, TableSchema> inputs, String left, String right) {
        var used = new HashSet<String>();
        var result = new ArrayList<FormField>();
        for (var input : List.of(left, right)) for (var c : inputs.get(input).columns()) {
            String name = c.name();
            if (used.contains(name)) name = "right_" + name;
            for (int i = 2; used.contains(name); i++) name = "right_" + c.name() + "_" + i;
            used.add(name);
            result.add(new FormField(name, input, c.name(), null, null));
        }
        return result;
    }

    /** A starting point for a new join: the first shared name and type, otherwise the first pair of one type. */
    public static Form join(Map<String, TableSchema> inputs, String left, String right) {
        Key match = null;
        for (var a : inputs.get(left).columns()) for (var b : inputs.get(right).columns()) {
            if (a.type() != b.type()) continue;
            boolean named = a.name().equals(b.name());
            if (named) return form(inputs, left, right, new Key(a.name(), b.name()));
            if (match == null) match = new Key(a.name(), b.name());
        }
        if (match == null) throw problem("These inputs have no fields of the same type to join on");
        return form(inputs, left, right, match);
    }

    private static Form form(Map<String, TableSchema> inputs, String left, String right, Key key) {
        return new Form(JoinType.INNER, left, right, List.of(key), suggest(inputs, left, right), null, null, null);
    }

    /** Finds one repeated key. Null components never match, so they cannot repeat. */
    public static PortableSql.Plan repeated(String input, TableSchema schema, List<String> columns) {
        var names = columns.stream().distinct().map(StageForms::quote).toList();
        return PortableSql.compile(Map.of(input, schema), "SELECT " + String.join(", ", names) + " FROM " + quote(input) + " WHERE "
                + names.stream().map(n -> n + " IS NOT NULL").collect(Collectors.joining(" AND "))
                + " GROUP BY " + String.join(", ", names) + " HAVING COUNT(*) > 1 LIMIT 1", List.of());
    }

    static String quote(String name) { return '"' + name.replace("\"", "\"\"") + '"'; }

    private record Writer(Map<String, TableSchema> inputs, String left, String right) {
        private String from() { return "\nFROM " + quote(left); }

        void compile(String sql) {
            try { if (PortableSql.compile(inputs, sql, List.of()).traits().aggregate()) throw problem("Use a SQL stage for totals"); }
            catch (QueryProblem problem) { throw problem; }
            catch (RuntimeException unsupported) { throw problem("This combination is outside the SQL profile"); }
        }

        /** Compiles one part alone, so that a mistake is reported against the part that contains it. */
        private String part(String text, String place, String before, String after) {
            if (text.length() > 4096) throw problem("Shorten " + place);
            try {
                String clean = PortableSql.text(PortableSql.expression(text));
                compile(before + clean + after);
                return clean;
            } catch (QueryProblem invalid) { throw problem("Check " + place); }
        }

        private ColumnDefinition column(String input, String name, String place) {
            var schema = inputs.get(input == null && right == null ? left : input);
            int position = schema == null || name == null ? -1 : position(schema, name);
            if (position < 0) throw problem("Choose an available source field for " + place);
            return schema.column(position);
        }

        private String reference(String input, String name) { return right == null ? quote(name) : quote(input) + "." + quote(name); }

        private String fields(List<FormField> fields, String source) {
            if (fields.isEmpty()) throw problem("Add at least one result field");
            var used = new HashSet<String>();
            var lines = new ArrayList<String>();
            for (var field : fields) {
                String name = field.name();
                if (name == null || name.isBlank() || name.length() > 128) throw problem("Enter a name for each result field");
                if (!used.add(name)) throw problem("Give each result field its own name. \"" + name + "\" appears more than once");
                String text = value(field, source);
                lines.add(text.equals(quote(name)) ? text : text + " AS " + quote(name));
            }
            return "SELECT\n  " + String.join(",\n  ", lines);
        }

        private String value(FormField field, String from) {
            String place = '"' + field.name() + '"';
            if (field.column() == null) {
                if (field.expression() == null || field.expression().isBlank()) throw problem("Choose a source field or enter an expression for " + place);
                return part(field.expression(), "the expression for " + place, "SELECT ", " AS x" + from);
            }
            var source = column(field.input(), field.column(), place);
            var type = source.type();
            String text = reference(field.input(), source.name());
            for (var operation : field.operations()) {
                if (operation.kind() == null) throw problem("Choose a rule for " + place);
                boolean words = switch (operation.kind()) {
                    case TRIM, LOWER, UPPER, EMPTY_TO_NULL -> true;
                    default -> false;
                };
                if (words && type != LogicalType.STRING) throw problem("Text rules for " + place + " need a text field");
                text = switch (operation.kind()) {
                    case TRIM -> "TRIM(" + text + ")";
                    case LOWER -> "LOWER(" + text + ")";
                    case UPPER -> "UPPER(" + text + ")";
                    case EMPTY_TO_NULL -> "NULLIF(" + text + ", '')";
                    case DEFAULT -> "COALESCE(" + text + ", " + literal(type, operation.value(), place) + ")";
                    case TO_DOUBLE -> {
                        if (type != LogicalType.INT32) throw problem("Decimal conversion for " + place + " needs a whole-number field");
                        type = LogicalType.DOUBLE;
                        yield "CAST(" + text + " AS DOUBLE)";
                    }
                };
            }
            return text;
        }

        private static String literal(LogicalType type, String value, String place) {
            String text = value == null ? "" : value;
            boolean valid = switch (type) {
                case STRING -> text.length() <= 4096;
                case INT32 -> text.matches("-?[0-9]{1,10}") && Long.parseLong(text) == (int) Long.parseLong(text);
                case DOUBLE -> text.matches("-?[0-9]{1,15}(\\.[0-9]{1,15})?");
                case BOOLEAN -> text.equals("true") || text.equals("false");
                default -> throw problem("Use a typed SQL parameter for date and time values in " + place);
            };
            if (!valid) throw problem("Enter a value of the field's type for " + place);
            return type == LogicalType.STRING ? "'" + text.replace("'", "''") + "'" : text;
        }

        /** Adds the filter and sort order to a statement whose fields have already been checked. */
        private String finish(String select, String from, Form form) {
            String sql = select + from;
            if (form.filter() != null && !form.filter().isBlank())
                sql += "\nWHERE " + part(form.filter(), "the record filter", "SELECT 1 AS x" + from + "\nWHERE ", "");
            compile(sql);
            if (form.order() == null || form.order().isBlank()) return sql;
            try {
                if (!(PortableSql.parse("SELECT 1 FROM t ORDER BY " + form.order()) instanceof SqlOrderBy sort)
                        || sort.offset != null || sort.fetch != null) throw problem("");
                sql += "\nORDER BY " + sort.orderList.stream().map(PortableSql::text).collect(Collectors.joining(", "));
                compile(sql);
                return sql;
            } catch (QueryProblem invalid) { throw problem("Check the sort order"); }
        }

        String projection(Form form) {
            return finish(form.fields() == null ? "SELECT *" : fields(form.fields(), from()), from(), form);
        }

        String validation(Form form) {
            var terms = form.rules().stream().map(this::rule).toList();
            String sql = "SELECT *" + from() + "\nWHERE " + (terms.isEmpty() ? "1 = 1" : String.join("\n  AND ", terms));
            compile(sql);
            return sql;
        }

        private String rule(Rule rule) {
            if (rule.kind() == null) throw problem("Choose a check for each rule");
            String value = rule.values().isEmpty() ? null : rule.values().getFirst();
            if (rule.kind() == Check.EXPRESSION) {
                if (value == null || value.isBlank()) throw problem("Enter a condition for each expression rule");
                return "(" + part(value, "the condition in each expression rule", "SELECT *" + from() + " WHERE ", "") + ")";
            }
            var source = column(null, rule.column(), "each rule");
            String place = '"' + source.name() + '"', name = quote(source.name());
            boolean number = source.type() == LogicalType.INT32 || source.type() == LogicalType.DOUBLE;
            boolean text = source.type() == LogicalType.STRING;
            boolean suits = switch (rule.kind()) {
                case REQUIRED -> true;
                case MIN, MAX -> number;
                case ONE_OF -> number || text;
                default -> text;
            };
            if (!suits) throw problem("Choose a check that suits the type of " + place);
            if (rule.kind() == Check.REQUIRED) return name + " IS NOT NULL";
            String check = switch (rule.kind()) {
                case NOT_EMPTY -> name + " <> ''";
                case MIN -> name + " >= " + literal(source.type(), value, place);
                case MAX -> name + " <= " + literal(source.type(), value, place);
                case MIN_LENGTH -> "CHAR_LENGTH(" + name + ") >= " + size(value, place);
                case MAX_LENGTH -> "CHAR_LENGTH(" + name + ") <= " + size(value, place);
                default -> {
                    if (rule.values().isEmpty() || rule.values().size() > 32) throw problem("Enter up to 32 permitted values for " + place);
                    yield name + " IN (" + rule.values().stream().map(v -> literal(source.type(), v, place))
                            .collect(Collectors.joining(", ")) + ")";
                }
            };
            return source.nullable() ? "(" + name + " IS NULL OR " + check + ")" : check;
        }

        private static String size(String value, String place) {
            if (value == null || !value.matches("[0-9]{1,5}")) throw problem("Enter a length for " + place);
            return value;
        }

        String join(Form form) {
            if (left == null || right == null || left.equals(right) || !inputs.containsKey(left) || !inputs.containsKey(right))
                throw problem("Choose two different inputs to join");
            if (form.join() == null) throw problem("Choose a join type");
            if (form.keys().isEmpty()) throw problem("Add at least one key pair");
            var keys = new ArrayList<String>();
            for (var key : form.keys()) {
                var a = column(left, key.left(), "each key pair");
                var b = column(right, key.right(), "each key pair");
                if (a.type() != b.type()) throw problem("Key fields \"" + a.name() + "\" and \"" + b.name() + "\" have different types");
                keys.add(reference(left, a.name()) + " = " + reference(right, b.name()));
            }
            var fields = form.fields() == null || form.fields().isEmpty() ? suggest(inputs, left, right) : form.fields();
            String from = from() + "\n" + form.join() + " JOIN " + quote(right) + "\n  ON " + String.join("\n  AND ", keys);
            return finish(fields(fields, from), from, form);
        }
    }
}
