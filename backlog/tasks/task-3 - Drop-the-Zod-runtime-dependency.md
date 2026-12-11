---
id: TASK-3
title: Drop the Zod runtime dependency
status: To Do
assignee: []
created_date: '2026-12-11T12:33:52Z'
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
- [ ] #1 zod is no longer in dependencies and nothing under src imports it
- [ ] #2 An invalid balance-editor.json still fails at startup with a message naming the bad field
- [ ] #3 Malformed save requests are still rejected with 400 before anything is written
- [ ] #4 Existing manifest and server tests pass unchanged in behaviour
<!-- AC:END -->
