---
id: TASK-2
title: Time out postSave hooks so a stuck hook cannot block the rest
status: To Do
assignee: []
created_date: '2026-12-11T12:33:50Z'
labels: []
dependencies: []
references:
  - src/server.ts
  - src/external-validator.ts
priority: medium
type: bug
ordinal: 2000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
postSave hooks from balance-editor.json run one after another, after the save reply (src/server.ts runPostSaveHooks). Neither webhook fetch nor command hooks have a timeout. A webhook that never answers (engine not running, firewall drop) or a command that never exits stops every later hook of that save, and each further save starts another chain that also hangs, so pending requests and child processes pile up for the lifetime of the editor server. Saving itself is not blocked. Unity/Defold projects are the main users of postSave, so this is where they will hit it. validateCommand already has a timeout in src/external-validator.ts; postSave never got one.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [ ] #1 A webhook hook that does not answer within the timeout is aborted, reported through onError, and the next hook still runs
- [ ] #2 A command hook that does not exit within the timeout is killed (including on Windows), reported through onError, and the next hook still runs
- [ ] #3 Hooks that finish in time behave as before
- [ ] #4 Tests in src/server.test.ts cover a hanging webhook and a hanging command
<!-- AC:END -->
