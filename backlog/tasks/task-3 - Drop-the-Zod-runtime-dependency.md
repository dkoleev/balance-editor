---
id: TASK-3
title: Drop the Zod runtime dependency
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-11T12:33:52Z'
updated_date: '2026-12-11T13:08:53Z'
labels: []
dependencies: []
references:
  - src/project.ts
  - src/server.ts
priority: low
type: enhancement
ordinal: 3000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The Balance Editor is meant for any engine (Unity, Defold, PixiJS), and the design goal from hell-slots-game ADR 0009 is that projects edit balance files without depending on PixiJS or Zod. Zod is still a runtime dependency: src/project.ts validates balance-editor.json with it (including readable error messages via z.prettifyError) and src/server.ts validates the save request body. Every npx user downloads it although Ajv, already a dependency, can validate JSON. Not urgent: it works correctly; the cost is install size and a second validation library.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 zod is no longer in dependencies and nothing under src imports it
- [x] #2 An invalid balance-editor.json still fails at startup with a message naming the bad field
- [x] #3 Malformed save requests are still rejected with 400 before anything is written
- [x] #4 Existing manifest and server tests pass unchanged in behaviour
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Add tests: invalid balance-editor.json fails loadBalanceProject naming the field; malformed PUT bodies get 400 with no write.
2. Replace Zod manifest schema in src/project.ts with a JSON Schema checked by createAjvValidator; hand-write BalanceManifest/PostSaveHook types.
3. Replace Zod save-request schema in src/server.ts the same way, keeping the unique-domain check.
4. Remove zod from package.json/lockfile; typecheck and run full suite.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Manifest and save-request shapes are now JSON Schemas run through createAjvValidator; types are hand-written. Webhook check is ^https?:// (stricter than z.url, but fetch only sends http(s) anyway). Added tests: malformed PUT bodies -> 400 with no write; bad manifests fail loadBalanceProject naming the field. tsc, oxlint, full vitest pass. Pre-existing flake: "kills a postSave command that never exits" sometimes fails on Windows with EPERM removing the temp dir in afterEach (killed process still holds it).
<!-- SECTION:NOTES:END -->
