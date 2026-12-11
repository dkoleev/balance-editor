---
id: TASK-2
title: Time out postSave hooks so a stuck hook cannot block the rest
status: Done
assignee:
  - '@claude'
created_date: '2026-12-11T12:33:50Z'
updated_date: '2026-12-11T12:55:37Z'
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
- [x] #1 A webhook hook that does not answer within the timeout is aborted, reported through onError, and the next hook still runs
- [x] #2 A command hook that does not exit within the timeout is killed (including on Windows), reported through onError, and the next hook still runs
- [x] #3 Hooks that finish in time behave as before
- [x] #4 Tests in src/server.test.ts cover a hanging webhook and a hanging command
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. Export the process-tree kill from src/external-validator.ts so validator and hooks share it.
2. Add BalanceEditorServerOptions.postSaveTimeoutMs (default 15s, same as validateCommand).
3. Webhook: fetch with AbortSignal.timeout; command: timer that kills the tree and rejects.
4. Tests in src/server.test.ts: hanging webhook + hanging command, then a hook that still runs.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Review: named DEFAULT_POST_SAVE_TIMEOUT_MS; command test now asserts the hook PID is dead (verified it fails with the Windows tree-kill disabled). Known limit, pre-existing in validateCommand too: on macOS/Linux killProcessTree kills only the shell, so a shell that forks instead of exec'ing a command leaves it running.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Each postSave hook now has a timeout (BalanceEditorServerOptions.postSaveTimeoutMs, default 15s like validateCommand). Webhooks use AbortSignal.timeout; command hooks are killed with the process tree (taskkill /t /f on Windows), now shared with the validator as killProcessTree. A timeout is reported through onError and the next hook runs. Verified by two new tests in src/server.test.ts (hanging webhook, hanging command, each followed by a hook that must still run) and the existing postSave test, plus the full suite (91 passing), tsc and oxlint. The timeout is not configurable from balance-editor.json; it is a server option only.
<!-- SECTION:FINAL_SUMMARY:END -->
