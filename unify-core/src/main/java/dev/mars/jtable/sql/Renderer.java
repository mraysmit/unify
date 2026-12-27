package dev.mars.jtable.sql;

import dev.mars.jtable.core.schema.*;
import dev.mars.jtable.io.common.engine.*;
import org.apache.calcite.rel.*;
import org.apache.calcite.rel.core.*;
import org.apache.calcite.rex.*;
import org.apache.calcite.sql.SqlKind;

import java.io.IOException;
import java.util.*;
import java.util.function.IntFunction;
import java.util.stream.*;

/**
 * Closed translation from Calcite operators to physical columns, with a stable ordinal on every result. When tracing,
 * every result also has a column that lists the input records behind each row, as {@code input:ordinal} pairs.
 */
final class Renderer {
    /** Longer lists are cut here, so a wide group cannot multiply through later joins. */
    static final int TRACE_CHARS = 4000;

    /** One join as rendered. Each side is a query, and the condition calls the sides l and r. */
    record Pair(JoinRelType type, List<String> leftInputs, List<String> rightInputs, String left, String right, String on) {}

    private final ExecutionEngine engine;
    private final Map<String, DatasetHandle> tables;
    private final List<Object> parameters;
    private final List<Object> values = new ArrayList<>();
    private final List<String> joins = new ArrayList<>();
    private final List<Pair> pairs = new ArrayList<>();
    private final List<String> inputs;
    private boolean aggregate, ordered;
    private int nodes;

    Renderer(ExecutionEngine engine, Map<String, DatasetHandle> tables, List<Object> parameters) {
        this(engine, tables, parameters, null);
    }

    /** Traces records when {@code inputs} names what each number in the trace column stands for. */
    Renderer(ExecutionEngine engine, Map<String, DatasetHandle> tables, List<Object> parameters, List<String> inputs) {
        this.inputs = inputs;
        this.engine = engine;
        this.tables = tables;
        this.parameters = parameters;
    }

    PortableSql.Traits traits() { return new PortableSql.Traits(joins.size(), aggregate, ordered); }
    List<Pair> pairs() { return pairs; }
    private String trace(String expression) { return inputs == null ? "" : "," + expression + " AS w"; }

    DatasetHandle execute(String name, TableSchema schema, String sql, long limit, PortableSql.JoinBudget budget) throws IOException {
        for (String join : joins) {
            String check = "SELECT COUNT(*) c1,1 o FROM (SELECT 1 " + join + " LIMIT " + (budget.remaining() + 1) + ") pairs";
            String temp = UUID.randomUUID().toString();
            var tally = TableSchema.of(List.of(ColumnDefinition.required("pairs", LogicalType.INT32)));
            var count = materialize(temp, tally, check, 1);
            try (var rows = engine.scan(count, 1)) {
                budget.charge((Integer) rows.nextBatch().value(0, 0));
            } finally { engine.drop(temp); }
        }
        return materialize(name, schema, sql, limit);
    }

    DatasetHandle materialize(String name, TableSchema schema, String template, long limit) throws IOException {
        var args = new ArrayList<>();
        String sql = java.util.regex.Pattern.compile("@([0-9]+)@").matcher(template).replaceAll(m -> {
            args.add(values.get(Integer.parseInt(m.group(1))));
            return "?";
        });
        return engine.materialize(name, schema, sql, args, limit);
    }

    private String bind(Object value) {
        values.add(value);
        return "@" + (values.size() - 1) + "@";
    }

    private static String col(int i) { return "c" + (i + 1); }
    private static String list(int size, IntFunction<String> f) {
        return IntStream.range(0, size).mapToObj(f).collect(Collectors.joining(","));
    }
    private static String pass(int size) { return list(size, Renderer::col); }
    private static IllegalArgumentException unsupported() {
        return new IllegalArgumentException("Operation outside the portable SQL profile");
    }

    String render(RelNode node) {
        if (++nodes > 64) throw unsupported();
        int n = node.getRowType().getFieldCount();
        if (n == 0 || n > 128) throw unsupported();
        String sql = switch (node) {
            case TableScan scan -> {
                String alias = scan.getTable().getQualifiedName().getLast();
                var table = tables.get(alias);
                if (engine != null && (table == null || !table.table().matches("b[0-9a-f]{32}")
                        || !engine.name().equals(table.engine()) || table.schema().size() != n)) throw unsupported();
                yield "SELECT " + pass(n) + ",o" + trace(inputs == null ? null : "'" + inputs.indexOf(alias) + ":'||CAST(o AS VARCHAR)")
                        + " FROM " + (engine == null ? "binding" : table.table());
            }
            case Project project -> {
                String input = render(project.getInput());
                yield "SELECT " + list(n, i -> expression(project,project.getProjects().get(i)) + " AS " + col(i))
                        + ",o" + trace("w") + " FROM (" + input + ") p";
            }
            case Filter filter -> "SELECT * FROM (" + render(filter.getInput()) + ") f WHERE "
                    + expression(filter,filter.getCondition());
            case Sort sort -> {
                var keys = new ArrayList<String>();
                for (var key : sort.getCollation().getFieldCollations()) {
                    boolean desc = key.getDirection().isDescending();
                    boolean first = switch (key.nullDirection) {
                        case FIRST -> true;
                        case LAST -> false;
                        default -> !desc;
                    };
                    keys.add(col(key.getFieldIndex()) + (desc ? " DESC" : " ASC") + (first ? " NULLS FIRST" : " NULLS LAST"));
                }
                ordered |= !keys.isEmpty();
                keys.add("o");
                String order = String.join(",", keys);
                String range = sort.fetch == null ? "" : " LIMIT " + range(sort.fetch);
                if (sort.offset != null) range += (sort.fetch == null ? " LIMIT 2147483647" : "") + " OFFSET " + range(sort.offset);
                yield "SELECT " + pass(n) + ",ROW_NUMBER() OVER(ORDER BY " + order + ") AS o" + trace("w") + " FROM ("
                        + render(sort.getInput()) + ") s ORDER BY " + (n + 1) + range;
            }
            case Join join -> {
                String type = switch (join.getJoinType()) {
                    case INNER -> " INNER ";
                    case LEFT -> " LEFT ";
                    case RIGHT -> " RIGHT ";
                    case FULL -> " FULL ";
                    default -> throw unsupported();
                };
                int width = join.getLeft().getRowType().getFieldCount();
                IntFunction<String> ref = i -> i < width ? "l." + col(i) : "r." + col(i - width);
                equi(join.getCondition(), width);
                String left = render(join.getLeft()), right = render(join.getRight()), on = expr(join.getCondition(), ref);
                String from = "FROM (" + left + ") l" + type + "JOIN (" + right + ") r ON " + on;
                joins.add(from);
                pairs.add(new Pair(join.getJoinType(), scans(join.getLeft()), scans(join.getRight()), left, right, on));
                yield "SELECT " + list(n, i -> ref.apply(i) + " AS " + col(i))
                        + ",ROW_NUMBER() OVER(ORDER BY l.o NULLS LAST,r.o NULLS LAST) AS o"
                        + trace(cut("COALESCE(l.w||',','')||COALESCE(r.w,'')")) + " " + from;
            }
            case Aggregate agg -> {
                if (agg.getGroupType() != Aggregate.Group.SIMPLE) throw unsupported();
                aggregate = true;
                var keys = agg.getGroupSet().asList();
                String fields = list(n, i -> (i < keys.size() ? col(keys.get(i))
                        : aggregate(agg.getAggCallList().get(i - keys.size()))) + " AS " + col(i));
                yield "SELECT " + fields + ",COALESCE(MIN(o),1) AS o" + trace(cut("GROUP_CONCAT(w,',')"))
                        + " FROM (" + render(agg.getInput()) + ") a"
                        + (keys.isEmpty() ? "" : " GROUP BY " + list(keys.size(), i -> "a." + col(keys.get(i))));
            }
            case Union union -> {
                if (!union.all) throw unsupported();
                StringJoiner branches = new StringJoiner(" UNION ALL ");
                int k = 0;
                for (var child : branches(union))
                    branches.add("SELECT u.*," + k++ + " AS branch FROM (" + render(child) + ") u");
                yield "SELECT " + pass(n) + ",ROW_NUMBER() OVER(ORDER BY branch,o) AS o" + trace("w") + " FROM (" + branches + ") x";
            }
            default -> throw unsupported();
        };
        if (sql.length() > (inputs == null ? 65536 : 131072)) throw unsupported();
        return sql;
    }

    private static String cut(String list) { return "SUBSTR(" + list + ",1," + TRACE_CHARS + ")"; }

    /** Calcite nests each further branch one level deeper. SQLite refuses a statement that is nested too deeply. */
    private static List<RelNode> branches(RelNode node) {
        return node instanceof Union union && union.all ? union.getInputs().stream().flatMap(child -> branches(child).stream()).toList() : List.of(node);
    }

    private static List<String> scans(RelNode node) {
        if (node instanceof TableScan scan) return List.of(scan.getTable().getQualifiedName().getLast());
        return node.getInputs().stream().flatMap(child -> scans(child).stream()).distinct().toList();
    }

    private static int range(RexNode value) {
        if (!(value instanceof RexLiteral literal)) throw unsupported();
        int count = literal.getValueAs(java.math.BigDecimal.class).intValueExact();
        if (count < 0) throw unsupported();
        return count;
    }

    private static void equi(RexNode expression, int width) {
        if (!(expression instanceof RexCall call)) throw unsupported();
        if (call.getKind() == SqlKind.AND) {
            for (var condition : call.operands) equi(condition, width);
        } else if (call.getKind() != SqlKind.EQUALS || !(call.operands.get(0) instanceof RexInputRef a)
                || !(call.operands.get(1) instanceof RexInputRef b)
                || (a.getIndex() < width) == (b.getIndex() < width)
                || !a.getType().getSqlTypeName().equals(b.getType().getSqlTypeName())) throw unsupported();
    }

    private static String aggregate(AggregateCall call) {
        var kind = call.getAggregation().getKind();
        if (call.hasFilter() || call.isApproximate() || call.getArgList().size() > 1
                || !Set.of(SqlKind.COUNT, SqlKind.SUM, SqlKind.MIN, SqlKind.MAX, SqlKind.AVG).contains(kind)) throw unsupported();
        return kind.name() + "(" + (call.isDistinct() ? "DISTINCT " : "")
                + (call.getArgList().isEmpty() ? "*" : col(call.getArgList().getFirst())) + ")";
    }

    private boolean duck() { return engine != null && engine.name().equals("duckdb"); }

    private String expression(RelNode node, RexNode value) {
        // Calcite can fold IN and BETWEEN into a single search argument.
        return expr(RexUtil.expandSearch(node.getCluster().getRexBuilder(), null, value),Renderer::col);
    }

    private String checked(String sql, RexCall call) {
        if (sql.length() > 65536) throw unsupported();
        var type = PortableSql.logical(call.getType());
        if (type == LogicalType.INT32 && !duck()) return "unify_INT32(" + sql + ")";
        if (type != LogicalType.DOUBLE) return sql;
        if (!duck()) return "unify_finite(" + sql + ")";
        return "(CASE WHEN NOT isfinite(" + sql + ") THEN error('non-finite result') ELSE " + sql + " END)";
    }

    private String fromText(String x, LogicalType target) {
        if (!duck()) return "unify_" + target.name() + "(" + x + ")";
        String pattern = switch (target) {
            case INT32 -> "[+-]?[0-9]+";
            case DOUBLE -> "[+-]?([0-9]+([.][0-9]*)?|[.][0-9]+)([eE][+-]?[0-9]+)?";
            case BOOLEAN -> "(?i:true|false)";
            case DATE -> "[0-9]{4}-[0-9]{2}-[0-9]{2}";
            case TIME -> "[0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]+)?)?";
            case LOCAL_DATETIME -> "[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}([.][0-9]+)?)?";
            default -> throw unsupported();
        };
        return "(CASE WHEN " + x + " IS NULL THEN NULL WHEN regexp_full_match(" + x + ",'" + pattern
                + "') THEN CAST(" + x + " AS " + PortableSql.sqlType(target).name() + ") ELSE error('invalid cast') END)";
    }

    private String expr(RexNode value, IntFunction<String> ref) {
        if (value instanceof RexInputRef field) return ref.apply(field.getIndex());
        if (value instanceof RexDynamicParam param)
            return bind(engine == null ? null : parameters.get(param.getIndex()));
        if (value instanceof RexLiteral literal) {
            if (literal.isNull()) return "NULL";
            return bind(switch (PortableSql.logical(literal.getType())) {
                case STRING -> literal.getValueAs(String.class);
                case INT32 -> literal.getValueAs(java.math.BigDecimal.class).intValueExact();
                case DOUBLE -> literal.getValueAs(Double.class);
                case BOOLEAN -> literal.getValueAs(Boolean.class);
                default -> throw unsupported();
            });
        }
        if (!(value instanceof RexCall call)) throw unsupported();
        if (call.getOperator().getName().equalsIgnoreCase("TRIM")) {
            if (call.operands.size() != 3 || !call.operands.getFirst().toString().contains("BOTH")) throw unsupported();
            return "TRIM(" + expr(call.operands.getLast(), ref) + "," + expr(call.operands.get(1), ref) + ")";
        }
        var args = call.operands.stream().map(v -> expr(v, ref)).toList();
        if (args.isEmpty()) throw unsupported();
        String x = args.getFirst();
        String y = args.getLast();
        return switch (call.getKind()) {
            case AND, OR -> "(" + String.join(" " + call.getKind().name() + " ", args) + ")";
            case NOT -> "(NOT " + x + ")";
            case IS_NULL -> "(" + x + " IS NULL)";
            case IS_NOT_NULL -> "(" + x + " IS NOT NULL)";
            case EQUALS, NOT_EQUALS, LESS_THAN, LESS_THAN_OR_EQUAL, GREATER_THAN, GREATER_THAN_OR_EQUAL,
                    PLUS, MINUS, TIMES -> {
                var left = PortableSql.logical(call.operands.getFirst().getType());
                var right = PortableSql.logical(call.operands.getLast().getType());
                if (left != right && !(Set.of(LogicalType.INT32,LogicalType.DOUBLE).containsAll(List.of(left,right))))
                    throw new PortableSql.QueryProblem("Use an explicit conversion for incompatible operands");
                String op = switch (call.getKind()) {
                    case EQUALS -> "=";
                    case NOT_EQUALS -> "<>";
                    case LESS_THAN -> "<";
                    case LESS_THAN_OR_EQUAL -> "<=";
                    case GREATER_THAN -> ">";
                    case GREATER_THAN_OR_EQUAL -> ">=";
                    case PLUS -> "+";
                    case MINUS -> "-";
                    default -> "*";
                };
                String sql = "(" + x + op + y + ")";
                yield switch (call.getKind()) {
                    case PLUS, MINUS, TIMES -> checked(sql,call);
                    default -> sql;
                };
            }
            case MINUS_PREFIX -> checked("(-" + x + ")",call);
            case DIVIDE -> checked("(CASE WHEN " + y + "=0 THEN "
                    + (duck() ? "error('division by zero')" : "abs(-9223372036854775808)")
                    + " ELSE CAST(" + x + " AS DOUBLE)/" + y + " END)",call);
            case CAST -> {
                var source = PortableSql.logical(call.operands.getFirst().getType());
                var target = PortableSql.logical(call.getType());
                if (source == LogicalType.STRING && target != source) yield checked(fromText(x,target),call);
                if (source != target && !(source == LogicalType.INT32 && target == LogicalType.DOUBLE)) throw unsupported();
                // SQLite stores temporal values as text. Its CAST to DATE or TIME keeps only a leading number.
                boolean temporal = target == LogicalType.DATE || target == LogicalType.TIME || target == LogicalType.LOCAL_DATETIME;
                yield temporal && !duck() ? x : "CAST(" + x + " AS " + PortableSql.sqlType(target).name() + ")";
            }
            case CASE -> {
                StringBuilder result = new StringBuilder("CASE");
                for (int i = 0; i < args.size() - 1; i += 2)
                    result.append(" WHEN ").append(args.get(i)).append(" THEN ").append(args.get(i + 1));
                yield result + " ELSE " + y + " END";
            }
            default -> switch (call.getOperator().getName().toUpperCase(Locale.ROOT)) {
                case "COALESCE" -> "COALESCE(" + String.join(",", args) + ")";
                case "||" -> "(" + x + "||" + y + ")";
                case "ABS" -> checked("ABS(" + x + ")",call);
                case "CHAR_LENGTH", "CHARACTER_LENGTH" -> "LENGTH(" + x + ")";
                case "LOWER", "UPPER" -> {
                    String lo = "abcdefghijklmnopqrstuvwxyz", hi = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
                    boolean upper = call.getOperator().getName().equalsIgnoreCase("UPPER");
                    yield duck() ? "translate(" + x + ",'" + (upper ? lo : hi) + "','" + (upper ? hi : lo) + "')"
                            : (upper ? "UPPER(" : "LOWER(") + x + ")";
                }
                default -> throw unsupported();
            };
        };
    }
}
