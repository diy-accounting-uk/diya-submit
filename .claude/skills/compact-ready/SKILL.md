---
name: compact-ready
description: Make the session safe to compact, clear or restart, write the handover file ../diya-private/sessions/HANDOVER_SUBMIT.md, print it, and answer yes or not yet for /compact, /clear and a restart of Claude Code. Commits work, writes NEXT.md back and puts chat decisions in files, and destroys nothing. Runs when the context limit hook asks for it, after every verified merge and at the end of every /board render. Invoke when the operator asks "compact ready", "can I compact", "can I clear", "can I restart", or wants a clean break.
---

<!-- SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0 -->
<!-- Copyright (C) 2006-2026 DIY Accounting Limited -->

<!-- @capability DEV-62 Write the handover file and say whether a compaction, a clear or a restart is safe
- **Use when:** the context limit hook asks for it, the operator asks whether a /compact, a /clear or a restart is safe, after a verified merge, and at the end of every /board render.
- **Does:** compact-ready gathers the session's live work, commits it, writes NEXT.md back, writes and prints the handover file, and answers yes or not yet for /compact, /clear and a restart. /handover reads the file on the other side of each of them.
- **Run:** `/compact-ready`
- **Entry:** `.claude/skills/compact-ready/SKILL.md`
- **Files:** .claude/skills/compact-ready/SKILL.md, .claude/skills/compact-ready/gather.sh, .claude/hooks/compact-ready-at-limit.mjs, .claude/hooks/compact-ready-at-limit.test.mjs, .claude/skills/handover/SKILL.md, .claude/skills/board/SKILL.md
- **Keywords:** compact, compaction, auto-compact, context limit, clear, restart, session handover, break, resume, continue, handover file
- **Related:** DEV-27, DEV-70
@end-capability -->

# compact-ready

A compaction keeps a summary, `/clear` keeps nothing, and a restart ends the process. This skill
puts what a later turn needs into commits, `NEXT.md`, the plans and the handover file, then says
which of the three is safe now. `/handover` reads the file afterwards (`CLAUDE.md`, "Context
Survival"). Nothing here destroys anything: never stop a process, remove a file, push code or merge.

## At the context limit

`.claude/hooks/compact-ready-at-limit.mjs` asks for this skill once, when little of the context is
left. The automatic compaction comes by itself soon after, and what runs goes on through it. So:

1. Do sections 1 to 3 at once. Wait for nothing: a sub-agent mid-edit, an open merge or a running
   command goes into the file as it is, with what to do next.
2. Read no large file or log.
3. Skip section 4. Reply with one line, and go on with the work.

## 1. Gather

Run `.claude/skills/compact-ready/gather.sh`. It reads every repository and prints what is not
quiet: uncommitted files, commits not on origin, worktrees, open pull requests, runs in progress,
and the age and the push state of the handover file. An `UNKNOWN` line is not quiet: read it again
by hand. Then take from the session what no command shows:

- Each background command, Monitor and sub-agent (`TaskList`), and each wakeup, `/loop` and job
  (`CronList`).
- Each cloud worker with a task, when a loop runs (the loop's own state command).
- Each request, decision, rule or source that the operator gave in chat and that no file holds yet.
- Each scratchpad or `/tmp` file that a later step names.

## 2. Save

| Found | Measure |
|---|---|
| Your own uncommitted files | Commit them, or name them in the handover file as deliberately left. Leave another session's files alone |
| Commits on `main` that are not on origin | Push them as a command of its own, when they are docs or `.claude/**` |
| A sub-agent mid-edit | `SendMessage` it to commit what it has and report |
| A sub-agent that reported, work not landed | Land it: one commit per row, content proof (`git diff <agent-branch> <batch> -- <files>` empty) |
| A merge between its gates and its verification | Finish it first |
| A `NEXT.md` row whose state changed | Write it back; run `npx vitest run app/unit-tests/nextShape.test.js`; commit; push |
| A request, decision, rule or source from the operator | Write it, in the operator's words, into its `NEXT.md` row, plan or memory |
| A scratchpad or `/tmp` file that a later step needs | Copy it under `target/` (gitignored) |

## 3. Write the handover file

`../diya-private/sessions/HANDOVER_SUBMIT.md` is one file, rewritten in place. It is
private because it holds ids and paths.

**What goes in:** only what is live now and is not on `NEXT.md` (operator, 2026-12-22). A board
task's step, date or command goes into that task's row. A later context acts on the file with no
memory of this one, so give each id, path, commit and command in full, and say what to do when the
thing ends. Leave out each question or suggestion that the session raised itself: it would read as
a decision that the operator owes.

```
# Handover: submit

Written <date>T<time>Z. It holds only what is live and has no board task.

## 1. Running
<label, id, start in UTC, log, how its end shows, what to do then, the command that starts it again>

## 2. Batches
<repository, branch, worktree, tip; the next steps in order, to the merge and the proof on prod>

## 3. Operator steps open
<each step in full, with its URL or its command>

## 4. Paths
<each file that a later step needs>

## 5. First actions
<numbered; the loop's command first when one runs>
```

A section with nothing live is empty. When every section is, leave the headings alone: that means
nothing to hand over.

Commit and push the file, then run `gather.sh` again. The last line must say `committed and pushed`,
and each thing that it lists must be in the file or on `NEXT.md`. Then print the whole file in the
reply. When `/board` runs this skill, print one line in its place: the file's path and its commit
(operator, 2026-12-26).

## 4. Answer

Print one line each for `/compact`, `/clear` and a restart: `yes`, or `not yet: <cause>`. It
describes the state at the moment it is printed. "Yes after <action>" is `not yet`: do the action,
gather again, and answer from that.

| Cause of `not yet` | `/compact` | `/clear` | Restart |
|---|---|---|---|
| A sub-agent is mid-edit with work not committed | x | x | x |
| A merge is between its gates and its verification | x | x | x |
| A question dialog is open | | x | x |
| A local command or sub-agent holds progress that takes more than 10 minutes to repeat (name it, the minutes done and its expected end) | | x | x |

`/clear` has the same causes as a restart, because the documentation does not say that running work
survives it. Nothing else is a cause: a pull request in CI, a deploy, a cloud worker, a nightly run,
a Monitor and a pending yes go on unaided, and the file names them.

For each `yes`, print the line that the operator runs, in a fenced block:

- `/compact Keep every operator request and decision, and what changed since the handover file was written. /handover reads ../diya-private/sessions/HANDOVER_SUBMIT.md next.`
- `/clear`
- Restart: close Claude Code, then run `./ccode` in the repository directory. Never print
  `claude --continue` or `--resume` (operator, 2026-12-21).

For a `not yet`, print no line: the operator runs what is printed. After a merge or a board render,
these answers are the last thing in the reply.
