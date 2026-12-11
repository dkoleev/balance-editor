---
id: TASK-5
title: Добавить кнопку Open in Google Sheets для подключённой таблицы
status: Done
assignee:
  - '@claude'
created_date: '2026-12-11T12:56:00Z'
updated_date: '2026-12-11T13:01:07Z'
labels:
  - ready-for-agent
dependencies: []
type: enhancement
ordinal: 5000
---

## Description

<!-- SECTION:DESCRIPTION:BEGIN -->
Пользователям редактора нужно быстро переходить из проекта к подключённой Google-таблице, чтобы просматривать и править её прямо в Google Sheets.
<!-- SECTION:DESCRIPTION:END -->

## Acceptance Criteria
<!-- AC:BEGIN -->
- [x] #1 После выбора таблицы рядом с элементом выбора появляется кнопка Open in Google Sheets, которая открывает выбранную таблицу проекта в новой вкладке.
- [x] #2 Пока таблица не выбрана, кнопка не отображается.
- [x] #3 После перезагрузки редактора кнопка открывает сохранённую таблицу проекта, а после смены выбора сразу открывает новую таблицу.
- [x] #4 Несохранённые правки в редакторе не блокируют открытие таблицы.
<!-- AC:END -->

## Implementation Plan

<!-- SECTION:PLAN:BEGIN -->
1. google.ts: export spreadsheetUrl(id) -> https://docs.google.com/spreadsheets/d/<id>/edit, unit-tested.
2. standalone.ts: <a target=_blank rel=noopener> "Open in Google Sheets" next to the picker; hidden when google.spreadsheet() is empty; href refreshed with the picker label (startup, after pick, after keys connect).
3. It is not one of the form sheet buttons, so unsaved changes do not disable it.
4. Style the link like the toolbar buttons.
<!-- SECTION:PLAN:END -->

## Implementation Notes

<!-- SECTION:NOTES:BEGIN -->
Added spreadsheetUrl(id) in google.ts (unit-tested) and an 'Open in Google Sheets' link in standalone.ts, hidden until a spreadsheet is remembered, refreshed at startup, after picking and after connecting keys. It is a plain link outside the form's sync buttons, so unsaved edits never disable it. User guide updated. Browser check not done: Chrome extension unavailable.

Review: standards and spec axes found no hard issues; renamed the link to sheetsLink and declared the picker before refreshChoice (539b160). Verified with a throwaway happy-dom run of standalone.ts: link hidden with no spreadsheet; after reload shows the saved project spreadsheet with target=_blank; stays visible while unsaved edits disable Export; picking another spreadsheet (stubbed Google picker) updates href immediately. Not checked in a real browser.
<!-- SECTION:NOTES:END -->

## Final Summary

<!-- SECTION:FINAL_SUMMARY:BEGIN -->
Added an 'Open in Google Sheets' link next to the spreadsheet picker in the standalone editor. It opens https://docs.google.com/spreadsheets/d/<id>/edit in a new tab, is hidden until the project has a chosen spreadsheet, and refreshes on startup, after picking and after connecting keys. It is a plain link outside the sync buttons, so unsaved edits never block it. spreadsheetUrl(id) is unit-tested; the UI behaviour was checked with a throwaway DOM script (no real browser). Edge: with no Google keys saved, the link stays hidden even if a spreadsheet is remembered.
<!-- SECTION:FINAL_SUMMARY:END -->
