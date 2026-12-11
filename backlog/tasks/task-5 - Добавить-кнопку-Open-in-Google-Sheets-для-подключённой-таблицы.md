---
id: TASK-5
title: Добавить кнопку Open in Google Sheets для подключённой таблицы
status: In Progress
assignee:
  - '@claude'
created_date: '2026-12-11T12:56:00Z'
updated_date: '2026-12-11T12:59:12Z'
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
- [ ] #1 После выбора таблицы рядом с элементом выбора появляется кнопка Open in Google Sheets, которая открывает выбранную таблицу проекта в новой вкладке.
- [ ] #2 Пока таблица не выбрана, кнопка не отображается.
- [ ] #3 После перезагрузки редактора кнопка открывает сохранённую таблицу проекта, а после смены выбора сразу открывает новую таблицу.
- [ ] #4 Несохранённые правки в редакторе не блокируют открытие таблицы.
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
<!-- SECTION:NOTES:END -->
