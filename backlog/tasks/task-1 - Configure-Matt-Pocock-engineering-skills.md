---
id: TASK-1
title: Configure Matt Pocock engineering skills
status: Done
assignee:
  - '@codex'
created_date: '2026-12-11T12:29:27Z'
updated_date: '2026-12-11T12:31:13Z'
labels: []
dependencies: []
modified_files:
  - AGENTS.md
  - CLAUDE.md
  - docs/agents/issue-tracker.md
  - docs/agents/domain.md
type: docs
ordinal: 1000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
The engineering skills need repo-specific instructions for finding tracked work and using domain documentation.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 The agent instructions point to Backlog.md and the single-context domain guide.
- [x] #2 The agent docs explain how to publish and fetch tasks and where to find the glossary and ADRs.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
Write the tracker and domain guides, add the Agent skills block to AGENTS.md, and verify that CLAUDE.md imports the shared instructions and both guide references resolve.
<!-- SECTION:PLAN:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Configured Backlog.md and the single-context domain layout. AGENTS.md contains the shared instructions and CLAUDE.md imports it. Verified both instruction files, the guide paths, and Backlog task creation, search, and retrieval.
<!-- SECTION:FINAL_SUMMARY:END -->
