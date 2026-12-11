---
id: TASK-4
title: Narrow the public API to the supported exports
status: To Do
assignee: []
created_date: '2026-12-11T12:33:55Z'
labels: []
dependencies: []
references:
  - src/index.ts
  - src/node.ts
  - README.md
priority: low
type: enhancement
ordinal: 4000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
src/index.ts and src/node.ts re-export every module with export *, so every internal helper is part of the published API and renaming one is formally a breaking change. While the package is 0.x and its only consumer is hell-slots-game, narrowing the surface is cheap; after more consumers appear it becomes a breaking release. Known consumer usage (hell-slots-game): mountBalanceForm, FieldSchema, googleSetupKey, googleSpreadsheetKey from "."; startBalanceEditor, MANIFEST_FILE from "./node"; the README also documents createBalanceRequestHandler.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 src/index.ts and src/node.ts list named exports instead of export *
- [ ] #2 Every export used by hell-slots-game and documented in README.md remains available
- [ ] #3 The change ships as a new minor version with the removed exports listed in the release notes or README
<!-- AC:END -->
