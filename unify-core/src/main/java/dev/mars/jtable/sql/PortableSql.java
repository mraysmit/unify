package dev.mars.jtable.sql;

import dev.mars.jtable.core.schema.*;
import dev.mars.jtable.io.common.engine.*;
import org.apache.calcite.avatica.util.Casing;
import org.apache.calcite.config.NullCollation;
import org.apache.calcite.rel.RelNode;
import org.apache.calcite.rel.type.*;
import org.apache.calcite.schema.impl.AbstractTable;
import org.apache.calcite.sql.*;
import org.apache.calcite.sql.dialect.CalciteSqlDialect;
import org.apache.calcite.sql.fun.SqlStdOperatorTable;
import org.apache.calcite.sql.parser.SqlParser;
import org.apache.calcite.sql.type.SqlTypeName;
import org.apache.calcite.sql.util.SqlShuttle;
import org.apache.calcite.sql.validate.SqlValidator;
import org.apache.calcite.sql.validate.SqlValidatorUtil;
import org.apache.calcite.sql2rel.SqlToRelConverter;
import org.apache.calcite.tools.Frameworks;

import java.io.IOException;
import java.util.*;

/** Compile against logical schemas before opening a single source. Only generated SQL reaches JDBC. */
public final class PortableSql {
    private PortableSql() {}
    private static final RelDataTypeSystem TYPES = new RelDataTypeSystemImpl() {
        @Override public RelDataType deriveAvgAggType(RelDataTypeFactory factory, RelDataType argument) {
            return factory.createTypeWithNullability(factory.createSqlType(SqlTypeName.DOUBLE),true);
        }
    };
    private static final SqlParser.Config PARSER = SqlParser.config().withCaseSensitive(true)
            .withUnquotedCasing(Casing.UNCHANGED).withQuotedCasing(Casing.UNCHANGED);
    /** Text generated for people. The stock dialect escapes every character outside ASCII. */
    static final SqlDialect TEXT = new CalciteSqlDialect(CalciteSqlDialect.DEFAULT_CONTEXT) {
        @Override public void quoteStringLiteral(StringBuilder buf, String charset, String value) {
            buf.append('\'').append(value.replace("'", "''")).append('\'');
        }
    };
    static String text(SqlNode node) { return node.toSqlString(TEXT).getSql(); }

    static SqlNode parse(String sql) {
        try { return SqlParser.create(sql, PARSER).parseQuery(); }
        catch (org.apache.calcite.sql.parser.SqlParseException e) { throw new QueryProblem("Invalid query at " + e.getPos()); }
    }
    static SqlNode expression(String sql) {
        try { return SqlParser.create(sql, PARSER).parseExpression(); }
        catch (org.apache.calcite.sql.parser.SqlParseException e) { throw new QueryProblem("Invalid expression"); }
    }

    /** The message locates a problem for the author. It can name a field but never repeats a value. */
    public static final class QueryProblem extends IllegalArgumentException {
        public QueryProblem(String message) { super(message); }
    }
    public record Origin(String input, String column) {}
    public record Traits(int joins, boolean aggregate, boolean ordered) {}

    /** A record is named by its ordinal in the dataset that holds it. */
    public record Link(String input, int record) {}
    /** The input records behind one result row. A long list is cut, and then {@code partial} is true. */
    public record Trace(int record, Set<Link> links, boolean partial) {}
    /** One side of a join, with the first of its records that found no match. */
    public record Side(List<String> inputs, int records, int unmatched, List<Trace> first) {}
    public record Match(boolean keepsLeft, boolean keepsRight, Side left, Side right) {}

    private static final TableSchema TRACE = TableSchema.of(List.of(ColumnDefinition.required("record", LogicalType.INT32),
            ColumnDefinition.nullable("sources", LogicalType.STRING)));
    private static final TableSchema RECORD = TableSchema.of(TRACE.columns().subList(0, 1));

    /** The ordinals of the first records of a result, in result order. */
    public static List<Integer> records(ExecutionEngine engine, DatasetHandle result, int limit) throws IOException {
        return ordinals(engine, "SELECT o FROM " + result.table() + " ORDER BY o LIMIT " + limit);
    }

    /** Records of a filter's input that are not in its result. A filter keeps the ordinals of its input. */
    public static List<Integer> removed(ExecutionEngine engine, DatasetHandle input, DatasetHandle result, int limit) throws IOException {
        return ordinals(engine, "SELECT i.o FROM " + input.table() + " i WHERE i.o NOT IN (SELECT o FROM " + result.table()
                + ") ORDER BY i.o LIMIT " + limit);
    }

    private static List<Integer> ordinals(ExecutionEngine engine, String sql) throws IOException {
        var result = new ArrayList<Integer>();
        try (var rows = engine.query(sql, RECORD, 128)) {
            for (var batch = rows.nextBatch(); batch != null; batch = rows.nextBatch())
                for (int i = 0; i < batch.rowCount(); i++) result.add((Integer) batch.value(i, 0));
        }
        return result;
    }

    /** One cumulative allowance per operation, including joins later reduced by a filter or LIMIT. */
    public static final class JoinBudget {
        private long remaining;
        public JoinBudget(long remaining) {
            if (remaining < 0 || remaining >= Integer.MAX_VALUE) throw new IllegalArgumentException("Invalid budget");
            this.remaining = remaining;
        }
        public long remaining() { return remaining; }
        void charge(long pairs) throws IOException {
            if (pairs < 0 || pairs > remaining) throw new IOException("Join budget exceeded");
            remaining -= pairs;
        }
    }

    public static final class Plan {
        private final RelNode root;
        private final List<LogicalType> types;
        private final TableSchema schema;
        private final List<Set<Origin>> origins;
        private final Traits traits;

        private Plan(RelNode root, List<LogicalType> types) {
            this.root = root;
            this.types = List.copyOf(types);
            var metadata = root.getCluster().getMetadataQuery();
            var fields = new ArrayList<ColumnDefinition>();
            var lineage = new ArrayList<Set<Origin>>();
            for (var field : root.getRowType().getFieldList()) {
                var set = new LinkedHashSet<Origin>();
                var sources = metadata.getColumnOrigins(root, field.getIndex());
                if (sources == null) throw new IllegalArgumentException("Cannot establish column origins");
                for (var source : sources) {
                    var table = source.getOriginTable();
                    set.add(new Origin(table.getQualifiedName().getLast(),
                            table.getRowType().getFieldNames().get(source.getOriginColumnOrdinal())));
                }
                lineage.add(Set.copyOf(set));
                fields.add(new ColumnDefinition(field.getName(), logical(field.getType()), field.getType().isNullable()));
            }
            if (fields.size() > 128) throw new IllegalArgumentException("Too many result columns");
            schema = TableSchema.of(fields);
            origins = List.copyOf(lineage);
            var check = new Renderer(null, Map.of(), List.of());
            check.render(root);
            traits = check.traits();
        }

        public TableSchema schema() { return schema; }
        public List<Set<Origin>> origins() { return origins; }
        public Traits traits() { return traits; }
        /** Equal digests read the same fields, in the same order, under the same names. */
        String digest() {
            return org.apache.calcite.plan.RelOptUtil.toString(root, SqlExplainLevel.DIGEST_ATTRIBUTES);
        }
        public boolean filterOnly() {
            var node = root;
            if (node instanceof org.apache.calcite.rel.core.Project project) {
                if (!org.apache.calcite.rex.RexUtil.isIdentity(project.getProjects(), project.getInput().getRowType()))
                    return false;
                node = project.getInput();
            }
            return node instanceof org.apache.calcite.rel.core.Filter filter
                    && filter.getInput() instanceof org.apache.calcite.rel.core.TableScan;
        }

        public DatasetHandle execute(ExecutionEngine engine, String name, Map<String, DatasetHandle> inputs,
                                     List<Object> parameters, long budget) throws IOException {
            return execute(engine, name, inputs, parameters, budget, new JoinBudget(budget));
        }

        public DatasetHandle execute(ExecutionEngine engine, String name, Map<String, DatasetHandle> inputs,
                                     List<Object> parameters, long budget, JoinBudget joins) throws IOException {
            if (types.size() != parameters.size()) throw new IllegalArgumentException("Parameter count");
            for (int i = 0; i < parameters.size(); i++) {
                ValueNormalizer.checkTyped(parameters.get(i), ColumnDefinition.nullable("argument", types.get(i)));
            }
            var renderer = new Renderer(engine, inputs, parameters);
            var sql = renderer.render(root);
            return renderer.execute(name, schema, sql, budget, joins);
        }

        /**
         * The input records behind each named record of a result that {@link #execute} already produced from the same
         * inputs. The query runs again, so this suits a bounded preview.
         */
        public List<Trace> trace(ExecutionEngine engine, Map<String, DatasetHandle> inputs, List<Object> parameters,
                                 Collection<Integer> records) throws IOException {
            if (records.isEmpty()) return List.of();
            var names = List.copyOf(inputs.keySet());
            var renderer = new Renderer(engine, inputs, parameters, names);
            String wanted = records.stream().map(String::valueOf).collect(java.util.stream.Collectors.joining(","));
            return read(engine, renderer, "SELECT o AS c1,w AS c2,o FROM (" + renderer.render(root) + ") t WHERE o IN (" + wanted + ")",
                    records.size(), records.size(), names).first();
        }

        /** How each join of this query matched its two sides, with at most {@code shown} records named per side. */
        public List<Match> matches(ExecutionEngine engine, Map<String, DatasetHandle> inputs, List<Object> parameters,
                                   long budget, int shown) throws IOException {
            if (traits.joins() == 0) return List.of();
            var names = List.copyOf(inputs.keySet());
            var renderer = new Renderer(engine, inputs, parameters, shown == 0 ? null : names);
            renderer.render(root);
            var result = new ArrayList<Match>();
            for (var pair : renderer.pairs()) result.add(new Match(pair.type().generatesNullsOnRight(), pair.type().generatesNullsOnLeft(),
                    side(engine, renderer, pair.leftInputs(), "l", pair.left(), "r", pair.right(), pair.on(), budget, shown, names),
                    side(engine, renderer, pair.rightInputs(), "r", pair.right(), "l", pair.left(), pair.on(), budget, shown, names)));
            return result;
        }

        private static Side side(ExecutionEngine engine, Renderer renderer, List<String> inputs, String a, String side, String b,
                                 String other, String on, long budget, int shown, List<String> names) throws IOException {
            String source = " FROM (" + side + ") " + a;
            int records = count(engine, renderer, source);
            String missing = source + " LEFT JOIN (" + other + ") " + b + " ON " + on + " WHERE " + b + ".o IS NULL";
            // Execution history needs two numbers, so leave the trace column out of the entire query.
            if (shown == 0) return new Side(inputs, records, count(engine, renderer, missing), List.of());
            var unmatched = read(engine, renderer, "SELECT " + a + ".o AS c1," + a + ".w AS c2," + a + ".o AS o"
                    + missing, budget, shown, names);
            return new Side(inputs, records, unmatched.records(), unmatched.first());
        }

        private static int count(ExecutionEngine engine, Renderer renderer, String from) throws IOException {
            String temp = UUID.randomUUID().toString();
            var total = renderer.materialize(temp, RECORD, "SELECT COUNT(*) AS c1,1 AS o" + from, 1);
            try (var rows = engine.scan(total, 1)) { return (Integer) rows.nextBatch().value(0, 0); }
            finally { engine.drop(temp); }
        }

        private record Read(int records, List<Trace> first) {}

        private static Read read(ExecutionEngine engine, Renderer renderer, String sql, long budget, int shown, List<String> names)
                throws IOException {
            String temp = UUID.randomUUID().toString();
            var held = renderer.materialize(temp, TRACE, sql, budget);
            var result = new ArrayList<Trace>();
            try (var rows = engine.scan(held, 128)) {
                for (var batch = rows.nextBatch(); batch != null && result.size() < shown; batch = rows.nextBatch())
                    for (int i = 0; i < batch.rowCount() && result.size() < shown; i++)
                        result.add(trace((Integer) batch.value(i, 0), (String) batch.value(i, 1), names));
            } finally { engine.drop(temp); }
            return new Read(Math.toIntExact(held.rowCount()), result);
        }

        private static Trace trace(int record, String sources, List<String> names) {
            var links = new LinkedHashSet<Link>();
            if (sources == null) return new Trace(record, links, false);
            boolean partial = sources.length() >= Renderer.TRACE_CHARS;
            // The last entry of a list that was cut can be half a number.
            String whole = partial ? sources.substring(0, sources.lastIndexOf(',') + 1) : sources;
            for (var entry : whole.split(",")) {
                int colon = entry.indexOf(':');
                if (colon > 0) links.add(new Link(names.get(Integer.parseInt(entry.substring(0, colon))),
                        Integer.parseInt(entry.substring(colon + 1))));
            }
            return new Trace(record, links, partial);
        }
    }

    public static Plan compile(Map<String, TableSchema> inputs, String sql, List<LogicalType> parameters) {
        if (sql == null || sql.isBlank() || sql.length() > 8192 || inputs.isEmpty() || inputs.size() > 16)
            throw new IllegalArgumentException("Invalid query size or scope");
        var catalog = Frameworks.createRootSchema(false);
        inputs.forEach((alias, schema) -> catalog.add(alias, new AbstractTable() {
            @Override public RelDataType getRowType(RelDataTypeFactory factory) {
                var builder = factory.builder();
                for (var field : schema.columns()) {
                    builder.add(field.name(), sqlType(field.type())).nullable(field.nullable());
                }
                return builder.build();
            }
        }));
        var config = Frameworks.newConfigBuilder().typeSystem(TYPES).defaultSchema(catalog).parserConfig(PARSER)
                .sqlValidatorConfig(SqlValidator.Config.DEFAULT.withTypeCoercionEnabled(false)
                        .withIdentifierExpansion(true).withDefaultNullCollation(NullCollation.LOW))
                // A long IN list stays a condition. Calcite otherwise joins it to a table of values.
                .sqlToRelConverterConfig(SqlToRelConverter.config().withInSubQueryThreshold(Integer.MAX_VALUE)).build();
        try (var planner = Frameworks.getPlanner(config)) {
            var parsed = planner.parse(sql);
            if (!Set.of(SqlKind.SELECT, SqlKind.ORDER_BY, SqlKind.WITH, SqlKind.UNION).contains(parsed.getKind()))
                throw new IllegalArgumentException("Only queries are permitted");
            int[] count = {0};
            var typed = parsed.accept(new SqlShuttle() {
                @Override public SqlNode visit(SqlDataTypeSpec type) {
                    if (!type.getTypeName().isSimple()) throw new QueryProblem("Use an unqualified portable CAST type");
                    var alias = switch (type.getTypeName().getSimple().toUpperCase(Locale.ROOT)) {
                        case "INT32", "INT" -> SqlTypeName.INTEGER;
                        case "REAL" -> SqlTypeName.DOUBLE;
                        case "TEXT", "STRING" -> SqlTypeName.VARCHAR;
                        case "BOOL" -> SqlTypeName.BOOLEAN;
                        case "LOCAL_DATETIME" -> SqlTypeName.TIMESTAMP;
                        default -> null;
                    };
                    if (alias == null) return type;
                    var pos = type.getParserPosition();
                    return new SqlDataTypeSpec(new SqlBasicTypeNameSpec(alias,pos),pos);
                }
                @Override public SqlNode visit(SqlDynamicParam param) {
                    if (param.getIndex() >= parameters.size()) throw new QueryProblem("Add a typed parameter for each ? in the SQL");
                    count[0]++;
                    var pos = param.getParserPosition();
                    var target = new SqlDataTypeSpec(new SqlBasicTypeNameSpec(sqlType(parameters.get(param.getIndex())), pos), pos);
                    return SqlStdOperatorTable.CAST.createCall(pos, param, target);
                }
                private void order(SqlNodeList items) {
                    if (items == null) return;
                    for (int i = 0; i < items.size(); i++) {
                        var item = items.get(i);
                        if (item.getKind() == SqlKind.NULLS_FIRST || item.getKind() == SqlKind.NULLS_LAST) continue;
                        var nulls = item.getKind() == SqlKind.DESCENDING ? SqlStdOperatorTable.NULLS_LAST : SqlStdOperatorTable.NULLS_FIRST;
                        items.set(i, nulls.createCall(item.getParserPosition(), item));
                    }
                }
                @Override public SqlNode visit(SqlCall call) {
                    if (call instanceof SqlOrderBy sort) order(sort.orderList);
                    if (call instanceof SqlSelect select) order(select.getOrderList());
                    if (call instanceof SqlBasicCall function && function.getOperator().getName().equalsIgnoreCase("LENGTH"))
                        function.setOperator(SqlStdOperatorTable.CHAR_LENGTH);
                    if (call.getKind() == SqlKind.DIVIDE) {
                        // Promote only numeric arguments. A CAST here would also accept unconverted text.
                        var pos = call.getParserPosition();
                        call.setOperand(0, SqlStdOperatorTable.MULTIPLY.createCall(pos,
                                SqlLiteral.createApproxNumeric("1E0",pos), call.operand(0)));
                    }
                    if (call.getKind() == SqlKind.UNION && !((SqlSetOperator) call.getOperator()).isAll())
                        throw new IllegalArgumentException("Only UNION ALL is portable");
                    if (call instanceof SqlSelect select && select.getHints() != null && !select.getHints().isEmpty())
                        throw new IllegalArgumentException("Query hints are unavailable");
                    return super.visit(call);
                }
            });
            if (count[0] != parameters.size()) throw new QueryProblem("Remove each parameter that has no ? in the SQL");
            var validated = planner.validate(typed);
            distinct(validated);
            return new Plan(planner.rel(validated).project(), parameters);
        } catch (org.apache.calcite.sql.parser.SqlParseException e) {
            throw new QueryProblem("Invalid query at " + e.getPos());
        } catch (org.apache.calcite.tools.ValidationException e) {
            if (e.getCause() instanceof org.apache.calcite.runtime.CalciteContextException c)
                throw new QueryProblem("Invalid reference or type at " + c.getPosLine() + "," + c.getPosColumn());
            throw new IllegalArgumentException("Query validation failed");
        } catch (org.apache.calcite.tools.RelConversionException e) {
            throw new IllegalArgumentException("Unsupported relational query");
        }
    }

    /** Calcite would rename a repeated result field to id0. The author chooses the name instead. */
    private static void distinct(SqlNode node) {
        switch (node) {
            case SqlOrderBy sort -> distinct(sort.query);
            case SqlWith with -> distinct(with.body);
            case SqlSelect select -> {
                var seen = new HashSet<String>();
                for (var item : select.getSelectList()) {
                    String name = SqlValidatorUtil.alias(item);
                    if (name != null && !seen.add(name))
                        throw new QueryProblem("Give each result field its own name. \"" + name + "\" appears more than once");
                }
            }
            case SqlCall call when call.getKind() == SqlKind.UNION -> distinct(call.operand(0));
            default -> { }
        }
    }

    /** Propose a binding rename, retaining the prior range variable for qualified projections. */
    public static String rename(Map<String, TableSchema> inputs, String sql, List<LogicalType> types,
                                String from, String to) {
        if (!inputs.containsKey(from) || inputs.containsKey(to) || !to.matches("[A-Za-z][A-Za-z0-9_]{0,62}"))
            throw new IllegalArgumentException("Invalid rename");
        compile(inputs, sql, types);
        try {
            var query = SqlParser.create(sql, PARSER).parseQuery();
            query.accept(new SqlShuttle() {
                SqlNode table(SqlNode node) {
                    if (node instanceof SqlIdentifier id && id.isSimple() && id.getSimple().equals(from))
                        return SqlStdOperatorTable.AS.createCall(id.getParserPosition(),
                                new SqlIdentifier(to, id.getParserPosition()), id);
                    if (node instanceof SqlCall as && as.getKind() == SqlKind.AS
                            && as.operand(0) instanceof SqlIdentifier id && id.isSimple() && id.getSimple().equals(from))
                        as.setOperand(0, new SqlIdentifier(to, id.getParserPosition()));
                    return node;
                }
                @Override public SqlNode visit(SqlCall call) {
                    if (call instanceof SqlWithItem with && (with.name.getSimple().equals(from) || with.name.getSimple().equals(to)))
                        throw new IllegalArgumentException("Conflicting local query name");
                    if (call instanceof SqlSelect select) select.setFrom(table(select.getFrom()));
                    if (call instanceof SqlJoin join) {
                        join.setLeft(table(join.getLeft()));
                        join.setRight(table(join.getRight()));
                    }
                    return super.visit(call);
                }
            });
            var next = new LinkedHashMap<>(inputs);
            next.put(to, next.remove(from));
            String proposal = text(query);
            compile(next, proposal, types);
            return proposal;
        } catch (org.apache.calcite.sql.parser.SqlParseException e) {
            throw new IllegalArgumentException("Invalid query");
        }
    }

    static SqlTypeName sqlType(LogicalType type) {
        return switch (type) {
            case STRING -> SqlTypeName.VARCHAR;
            case INT32 -> SqlTypeName.INTEGER;
            case DOUBLE -> SqlTypeName.DOUBLE;
            case BOOLEAN -> SqlTypeName.BOOLEAN;
            case DATE -> SqlTypeName.DATE;
            case TIME -> SqlTypeName.TIME;
            case LOCAL_DATETIME -> SqlTypeName.TIMESTAMP;
        };
    }

    static LogicalType logical(RelDataType type) {
        return switch (type.getSqlTypeName()) {
            case VARCHAR, CHAR -> LogicalType.STRING;
            case INTEGER, BIGINT, SMALLINT, TINYINT -> LogicalType.INT32;
            case FLOAT, REAL, DOUBLE, DECIMAL -> LogicalType.DOUBLE;
            case BOOLEAN -> LogicalType.BOOLEAN;
            case DATE -> LogicalType.DATE;
            case TIME -> LogicalType.TIME;
            case TIMESTAMP -> LogicalType.LOCAL_DATETIME;
            default -> throw new IllegalArgumentException("Unsupported result type");
        };
    }
}
