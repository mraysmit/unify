module dev.mars.jtable.sql {
    requires transitive dev.mars.jtable.io.common;
    requires calcite.core;
    requires avatica.core;
    requires com.google.common;
    exports dev.mars.jtable.sql;
}
