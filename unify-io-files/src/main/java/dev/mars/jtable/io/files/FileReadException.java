/*
 * Copyright 2025 Mark Andrew Ray-Smith Cityline Ltd
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */
package dev.mars.jtable.io.files;

import java.io.IOException;
import java.nio.file.Path;

/** Failure reported to a host without writing to its console. */
public final class FileReadException extends IOException {
    private static final long serialVersionUID = 1L;
    private final Path path;
    private final String format;

    public FileReadException(Path path, String format, Exception cause) {
        super("Cannot read " + format + " file " + path + ": " + cause.getMessage(), cause);
        this.path = path;
        this.format = format;
    }

    public Path path() { return path; }
    public String format() { return format; }
}
