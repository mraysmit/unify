# Unify project guidance

Unify is designed for desktop and laptop use. Do not spend time designing, implementing, testing or documenting mobile layouts unless the user explicitly requests it. Keep keyboard navigation, zoom and other desktop accessibility checks in scope.

## One suite: Unify sets the look and feel

Unify, Query Studio and annper are parts of one suite of applications. **Their look, feel and usability must be identical, and all of them follow Unify.** This is a firm requirement from the user. Do not propose exceptions to it.

- **The mockup is the visual reference** (decision D16). Its colours, fonts, spacing and corners are in `ui-mockup/presentation/workbench.css`. Build the same look independently in `unify-ui`. Where `unify-ui` differs from the mockup, the mockup decides.
- **Same stack.** React, strict TypeScript, Vite, React Router, Ant Design and its icons, Recharts, RTK Query, Zustand and Zod, at the same versions in every product.
- **Same behaviour.** Navigation, tabs, forms, tables, menus, dialogs, messages, loading, empty and error states, keyboard shortcuts and wording work the same way in every product.
- **Changes reach every product.** A change to the theme or to how a shared control works also applies to Query Studio and annper. Tell the user before making one.

## Read-only prototype

Treat the entire `ui-mockup/` folder as a read-only visual and functional reference. This includes its pages, scripts, styles, sample data, tests, configuration, lockfile and installed dependencies. Build production features and tests independently in `unify-server`, `unify-api`, `unify-ui` and the Java library modules.

Do not edit, move, delete, refactor, regenerate or migrate prototype files. Keep formatters, dependency installation, build output and test updates away from them. Use observed behavior to write independent production code and tests. Do not import or package prototype code, assets or fixtures.
