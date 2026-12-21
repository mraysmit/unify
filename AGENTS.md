# Unify project guidance

Unify is designed for desktop and laptop use. Do not spend time designing, implementing, testing or documenting mobile layouts unless the user explicitly requests it. Keep keyboard navigation, zoom and other desktop accessibility checks in scope.

## Read-only prototype

Treat the entire `ui-mockup/` folder as a read-only visual and functional reference. This includes its pages, scripts, styles, sample data, tests, configuration, lockfile and installed dependencies. Build production features and tests independently in `unify-server`, `unify-api`, `unify-ui` and the Java library modules.

Do not edit, move, delete, refactor, regenerate or migrate prototype files. Keep formatters, dependency installation, build output and test updates away from them. Use observed behavior to write independent production code and tests. Do not import or package prototype code, assets or fixtures.
