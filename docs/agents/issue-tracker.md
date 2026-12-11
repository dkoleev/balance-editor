# Issue tracker

Issues and specs are tracked as Backlog.md tasks. Use the `backlog` CLI from the repo root to read and update tasks. Follow the Backlog.md workflow in `AGENTS.md` and read the relevant lifecycle guide before acting.

## When a skill says “publish to the issue tracker”

Search for existing work with `backlog search "<query>" --type task --plain`. Use `backlog task create "<title>" --description "<body>"` to publish a new issue or spec. Use `--parent <task-id>` for a child ticket and `--depends-on <task-id>` for a blocker.

## When a skill says “fetch the relevant ticket”

Run `backlog task view <task-id> --plain`. If you only have a title or topic, search for the task first.

## Updating tickets

Use `backlog task edit <task-id>` to update task details, labels, dependencies, or status. Add comments with `--comment "<text>"`. Follow the task finalization guide before moving completed work to `Done`.
