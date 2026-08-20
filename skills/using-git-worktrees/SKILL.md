---
name: using-git-worktrees
description: Use when starting feature work that needs isolation from current workspace or before executing implementation plans - ensures an isolated workspace exists via native tools or git worktree fallback
---

# Using Git Worktrees

## Overview

Ensure work happens in an isolated workspace. Prefer your platform's native worktree tools. Fall back to manual git worktrees only when no native tool is available.

**Core principle:** Detect existing isolation first. Then use native tools. Then fall back to git. Never fight the harness.

**Announce at start:** "I'm using the using-git-worktrees skill to set up an isolated workspace."

## Step 0: Detect Existing Isolation

**Before creating anything, check if you are already in an isolated workspace.**

```bash
GIT_DIR=$(cd "$(git rev-parse --git-dir)" 2>/dev/null && pwd -P)
GIT_COMMON=$(cd "$(git rev-parse --git-common-dir)" 2>/dev/null && pwd -P)
BRANCH=$(git branch --show-current)
```

**Submodule guard:** `GIT_DIR != GIT_COMMON` is also true inside git submodules. Before concluding "already in a worktree," verify you are not in a submodule:

```bash
# If this returns a path, you're in a submodule, not a worktree — treat as normal repo
git rev-parse --show-superproject-working-tree 2>/dev/null
```

**If `GIT_DIR != GIT_COMMON` (and not a submodule):** You are already in a linked worktree. Skip to Step 2 (Project Setup). Do NOT create another worktree.

Report with branch state:
- On a branch: "Already in isolated workspace at `<path>` on branch `<name>`."
- Detached HEAD: "Already in isolated workspace at `<path>` (detached HEAD, externally managed). Branch creation needed at finish time."

**If `GIT_DIR == GIT_COMMON` (or in a submodule):** You are in a normal repo checkout.

Has the user already indicated their worktree preference in your instructions? If not, ask for consent before creating a worktree:

> "Would you like me to set up an isolated worktree? It protects your current branch from changes."

Honor any existing declared preference without asking. If the user declines consent, work in place and skip to Step 2.

## Step 1: Create Isolated Workspace

**You have two mechanisms. Try them in this order.**

### 1a. Native Worktree Tools (preferred)

The user has asked for an isolated workspace (Step 0 consent). Do you already have a way to create a worktree? It might be a tool with a name like `EnterWorktree`, `WorktreeCreate`, a `/worktree` command, or a `--worktree` flag. If you do, use it and skip to Step 2.

Native tools handle directory placement, branch creation, and cleanup automatically. Using `git worktree add` when you have a native tool creates phantom state your harness can't see or manage.

Only proceed to Step 1b if you have no native worktree tool available.

### 1b. Git Worktree Fallback

**Only use this if Step 1a does not apply** — you have no native worktree tool available. Create a worktree manually using git.

#### Directory Selection

Follow this priority order. Explicit user preference always beats observed filesystem state.

1. **Check your instructions for a declared worktree directory preference.** If the user has already specified one, use it without asking.

2. **Check for an existing project-local worktree directory:**
   ```bash
   ls -d .worktrees 2>/dev/null     # Preferred (hidden)
   ls -d worktrees 2>/dev/null      # Alternative
   ```
   If found, use it. If both exist, `.worktrees` wins.

3. **If there is no other guidance available**, default to `.worktrees/` at the project root.

#### Safety Verification (project-local directories only)

**MUST verify directory is ignored before creating worktree:**

```bash
git check-ignore -q .worktrees 2>/dev/null || git check-ignore -q worktrees 2>/dev/null
```

**If NOT ignored:** Add to .gitignore, commit the change, then proceed.

**Why critical:** Prevents accidentally committing worktree contents to repository.

#### Create the Worktree

```bash
# Determine path based on chosen location
path="$LOCATION/$BRANCH_NAME"

git worktree add "$path" -b "$BRANCH_NAME"
cd "$path"
```

**Sandbox fallback:** If `git worktree add` fails with a permission error (sandbox denial), tell the user the sandbox blocked worktree creation and you're working in the current directory instead. Then run setup and baseline tests in place.

## Step 2: Project Setup

**Detect, propose, and wait for authorization. Never run a package-manager install automatically.**

Auto-detect which manifest(s) are present, using the same file checks as before:

```bash
# Node.js ecosystem
if [ -f package.json ]; then : ; fi   # ecosystem: npm (also covers pnpm/yarn/bun projects — see note below)

# Rust
if [ -f Cargo.toml ]; then : ; fi     # ecosystem: cargo

# Python
if [ -f requirements.txt ]; then : ; fi   # ecosystem: pip
if [ -f pyproject.toml ]; then : ; fi     # ecosystem: poetry

# Go
if [ -f go.mod ]; then : ; fi         # ecosystem: go
```

A `package.json` identifies a Node.js-ecosystem project. If the project actually uses pnpm, yarn, or bun instead of npm (e.g. a `pnpm-lock.yaml`, `yarn.lock`, or `bun.lockb` is present), treat it the same way as the npm case below — same proposal-then-authorization flow, just with the matching command (`pnpm install`, `yarn install`, `bun install`).

**Do not execute an install command.** For each manifest detected, emit a structured capability request instead of running anything:

```
REQUEST_CAPABILITY
  type: package_install
  ecosystem: <npm | cargo | pip | poetry | go>
  command: "<the literal command, e.g. npm install>"   # display/audit-only — never executed via string interpolation, shell, or otherwise
  working_directory: <absolute path to the workspace root>
  reason: project_setup
  detected_manifest: <e.g. package.json>
```

Then:

- **Do not run the install command automatically**, no matter how confident the detection is.
- Tell the user clearly what was detected (the manifest) and what command would be needed to set up the project.
- **Ask for explicit authorization** before installing anything.
- **Do not proceed until that authorization is given.** No default-yes, no "I'll go ahead since you didn't object."
- **Do not treat generic continuation language** — "continue," "do it," "set it up," "keep going" — **as authorization for the install** unless the user's response is clearly and specifically about approving that install. When in doubt, ask again rather than assume.

**`REQUEST_CAPABILITY` is a declarative, interceptable signal only — it is not technical enforcement.** Emitting it does not, by itself, stop anything from running. Real enforcement today depends on Claude Code's own permission/approval system or a direct human answer to the authorization question above; in the future it may also depend on a Laguna Security Authorization Layer, which does not exist yet. Treat the absence of a human "yes" as "do not install," never the absence of a technical block as "safe to install."

**`npx` and similar remote-code-execution-shaped commands:** `npx` (and any other command that fetches and executes arbitrary remote code) is not one of the manifest-triggered cases above, but if you encounter a need for it during this skill's use, treat it with at least the same caution as a package install — propose it, explain it, and wait for explicit authorization before running it.

## Step 3: Verify Clean Baseline

Run tests to ensure workspace starts clean:

```bash
# Use project-appropriate command
npm test / cargo test / pytest / go test ./...
```

**If tests fail:** Report failures, ask whether to proceed or investigate.

**If tests pass:** Report ready.

### Report

```
Worktree ready at <full-path>
Tests passing (<N> tests, 0 failures)
Ready to implement <feature-name>
```

## Quick Reference

| Situation | Action |
|-----------|--------|
| Already in linked worktree | Skip creation (Step 0) |
| In a submodule | Treat as normal repo (Step 0 guard) |
| Native worktree tool available | Use it (Step 1a) |
| No native tool | Git worktree fallback (Step 1b) |
| `.worktrees/` exists | Use it (verify ignored) |
| `worktrees/` exists | Use it (verify ignored) |
| Both exist | Use `.worktrees/` |
| Neither exists | Check instruction file, then default `.worktrees/` |
| Directory not ignored | Add to .gitignore + commit |
| Permission error on create | Sandbox fallback, work in place |
| Tests fail during baseline | Report failures + ask |
| No package.json/Cargo.toml | Skip dependency install |

## Common Rationalizations

| Excuse | Reality |
|--------|---------|
| "I'm obviously not in a worktree — no need to check" | Run Step 0. Harness-created isolation and submodules both fool eyeballing; the detection commands settle it. |
| "`git worktree add` is quicker than hunting for a native tool" | A native tool (e.g. `EnterWorktree`) owns placement, branching, and cleanup. Bypassing it is the #1 mistake — it creates phantom state your harness can't see or manage. |
| "The worktree directory is surely ignored already" | Run `git check-ignore`. An unignored worktree directory commits the whole tree into the repo. |
| "Any directory name works" | Explicit instructions beat an existing project-local directory, which beats the `.worktrees/` default. |
| "The workspace is fresh — baseline tests can wait" | A dirty baseline makes every later failure ambiguous. Run the tests now; proceeding past failures is your human partner's call. |
