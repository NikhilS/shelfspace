## Summary
<!-- Describe what changed and why. -->

## Verification
- [ ] `npm run compile` & `npm run lint` pass with **0 warnings** (Google TS Style Guide, pure relative imports, explicit barrels, zero `any`/`!`/`@ts-*`/`eslint-disable`, Pino `serverLogger` on server).
- [ ] `npm test` passes (including `codebaseConventions.test.ts`, `schema.test.ts`, and `firestoreReadBudgets.test.ts` with 0 Vitest stderr warnings).
- [ ] Naming & domain vocabulary follow the Canonical Domain Glossary in `AGENTS.md` (`kebab-case` dirs, `*View.tsx`, `*Dialog.tsx`, `Shelf Care`, `catalog` router, `font-display`).
- [ ] `npm run build && npm run budget:check` & `npm run security:scan && npm run security:scan:dist` pass (and `npm run test:emulator` / `npm run test:e2e` if schema, auth, routing, or UI changed).
- [ ] Affected Evergreen docs (`docs/evergreen/`, `AGENTS.md`, `CONTRIBUTING.md`, `README.md`) are updated and pass the automated doc-path integrity gate.
