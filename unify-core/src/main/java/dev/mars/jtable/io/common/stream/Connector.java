package dev.mars.jtable.io.common.stream;

import java.util.Set;

/** Portable settings only. One-based positions, with header record zero denoting positional CSV. */
public record Connector(String format, Integer first, Integer last, Integer headerRecord, Boolean skipBlank,
                        String delimiter, String quote, String nullToken, String separator, String member,
                        String root, String row, String namespace, Boolean indented, Boolean replace,
                        @com.fasterxml.jackson.annotation.JsonInclude(com.fasterxml.jackson.annotation.JsonInclude.Include.NON_NULL)
                        String encoding) {
    public Connector(String format, Integer first, Integer last, Integer headerRecord, Boolean skipBlank,
                     String delimiter, String quote, String nullToken, String separator, String member,
                     String root, String row, String namespace, Boolean indented, Boolean replace) {
        this(format,first,last,headerRecord,skipBlank,delimiter,quote,nullToken,separator,member,root,row,namespace,
                indented,replace,null);
    }

    public java.nio.charset.Charset charset() {
        return encoding == null ? java.nio.charset.StandardCharsets.UTF_8 : java.nio.charset.Charset.forName(encoding);
    }
    public static final Set<String> FORMATS = Set.of("CSV", "JSON", "XML", "H2", "SQLITE", "ORACLE", "SQLSERVER", "HTTP_JSON");
    public static final Connector CSV = of("CSV");
    public static Connector of(String format) {
        return new Connector(format,null,null,null,null,null,null,null,null,null,null,null,null,null,null);
    }
    public Connector {
        if (format == null || !FORMATS.contains(format)) throw new IllegalArgumentException("Unknown connector");
        boolean csv = format.equals("CSV"), json = format.equals("JSON") || format.equals("HTTP_JSON");
        if (encoding != null && (!csv || !Set.of("UTF-8","ISO-8859-1","windows-1252","UTF-16LE","UTF-16BE").contains(encoding)))
            throw new IllegalArgumentException("Unsupported CSV encoding");
        if (first != null && first < 1 || last != null && last < (first == null ? 1 : first)
                || headerRecord != null && headerRecord < 0
                || csv && first != null && first <= (headerRecord == null ? 1 : headerRecord))
            throw new IllegalArgumentException("Invalid record range");
        if (!csv && (headerRecord != null || delimiter != null || quote != null || skipBlank != null
                || nullToken != null || separator != null)
                || !json && (member != null || indented != null)
                || !format.equals("XML") && (root != null || row != null || namespace != null))
            throw new IllegalArgumentException("Incompatible settings");
        if (delimiter != null && !delimiter.matches("[^\\r\\n]") || quote != null && !quote.matches("[^\\r\\n]")
                || (delimiter == null ? "," : delimiter).equals(quote == null ? "\"" : quote)
                || separator != null && !Set.of("\n","\r\n").contains(separator)
                || nullToken != null && (nullToken.length() > 128 || nullToken.contains(delimiter == null ? "," : delimiter)
                || nullToken.contains(quote == null ? "\"" : quote) || nullToken.contains("\n") || nullToken.contains("\r")))
            throw new IllegalArgumentException("Invalid CSV settings");
        if (root != null && !xmlName(root) || row != null && !xmlName(row) || member != null && member.isBlank())
            throw new IllegalArgumentException("Invalid document settings");
    }
    public static boolean xmlName(String name) { return name.matches("[\\p{L}_][\\p{L}\\p{N}._-]*"); }
    public int header() { return headerRecord == null ? 1 : headerRecord; }
    public int start() { return first != null ? first : format.equals("CSV") ? header() + 1 : 1; }
    public String rootName() { return root == null ? "records" : root; }
    public String rowName() { return row == null ? "row" : row; }
    public String uri() { return namespace == null ? "" : namespace; }
    public boolean remoteDatabase() { return format.equals("ORACLE") || format.equals("SQLSERVER"); }
    public boolean database() { return remoteDatabase() || format.equals("H2") || format.equals("SQLITE"); }
    public void validate(boolean output) {
        if (output && (format.equals("HTTP_JSON") || first != null || last != null || skipBlank != null
                || header() > 1 || database() && replace != null)
                || !output && (replace != null || indented != null || separator != null))
            throw new IllegalArgumentException("Invalid connector direction");
    }
}
