# AGENTS.md

This file defines the instructions and conventions for AI coding agents working in this repository. Follow the guidance here when making changes.

Add project-wide instructions as the project evolves. Each major topic should have its own top-level section under this document.

## Git Workflow and Commit Standards

All commits in this repository MUST follow the Conventional Commits 1.0.0 specification and the additional rules below.

### Commit Message Format

Every commit message must use this structure:

```text
<type>(<scope>): <imperative description>

<concise paragraph explaining what changed, why it changed, and relevant implementation details.>
```

The subject and body MUST be separated by a blank line. The body is mandatory for every commit, including small fixes. Write it as one concise paragraph, not as a list of bullet points.

### Allowed Commit Types

Use the type that most accurately describes the primary purpose of the change.

| Type | Use |
|---|---|
| `feat` | Introduces new functionality or a user-facing capability. |
| `fix` | Corrects a bug or unintended behavior. |
| `refactor` | Restructures or improves code without changing its external behavior. |
| `perf` | Improves performance or resource efficiency. |
| `test` | Adds, updates, or corrects tests without changing production behavior. |
| `docs` | Adds or updates documentation. |
| `chore` | Handles routine maintenance that does not fit another type. |
| `build` | Changes build scripts, tooling, or build dependencies. |
| `ci` | Changes continuous integration or deployment workflows. |
| `style` | Makes formatting or stylistic changes that do not affect code behavior. |
| `revert` | Reverts an earlier commit. |

Do not invent new commit types. If a change spans multiple categories, choose the type that best represents its primary purpose.

### Scope

Include a concise scope in parentheses to identify the affected module, subsystem, or feature.

Examples include `auth`, `api`, `mints`, `scheduler`, `wallet`, `database`, `indexer`, and `contracts`.

Use an existing project scope where one is established. Keep scopes lowercase and descriptive. Avoid vague scopes such as `misc`, `general`, or `updates`. If no meaningful scope exists, use an appropriate concise module name rather than inventing an unrelated one.

### Subject Line Rules

- Use lowercase for the type, scope, and description.
- Write the description in the imperative mood, such as `add`, `handle`, `prevent`, `remove`, or `improve`.
- Keep the subject concise and specific, ideally 50–72 characters.
- Do not end the subject with a period.
- Describe the main change, not the process used to make it.
- Avoid vague subjects such as `update code`, `fix issues`, `various changes`, or `minor improvements`.
- Do not include emojis or unnecessary ticket IDs.

### Commit Body Rules

The body MUST be a concise paragraph that:

- Explains what changed.
- Explains why the change was necessary or what problem it addresses.
- Mentions important implementation details when they help explain the change.
- Describes only changes actually included in the commit.

Keep the paragraph focused and readable. Avoid repeating the subject, adding unrelated context, or making claims that the diff does not support. Do not use bullet points for the normal commit body.

### Inspect the Diff Before Committing

This is mandatory. Never write a commit message based only on memory, task descriptions, chat history, or assumptions about the work.

Before creating a commit:

1. Inspect the repository status with `git status`.
2. Inspect the staged changes with `git diff --cached`.
3. If changes have not yet been staged, inspect the relevant unstaged diff with `git diff` and identify exactly which changes are intended for the commit.
4. Review relevant changed files and tests where necessary to understand the actual behavior and scope.
5. Confirm that the subject, type, scope, and body accurately describe the changes being committed.

The commit message MUST describe only the changes included in that commit. Do not mention unrelated work, unstaged changes, previously completed work, or intended changes that are not present in the commit.

Never stage unrelated user changes just to create a commit. Preserve the user's existing staging and working-tree changes unless explicitly instructed otherwise. If the intended commit contents are unclear, ask for clarification rather than guessing.

### Atomic Commits

Each commit should represent one logical, cohesive change.

- Keep unrelated features, fixes, refactors, and maintenance work in separate commits.
- Do not combine unrelated changes merely to reduce the number of commits.
- Prefer small, focused commits that are easy to review, understand, and revert.
- When a task contains multiple independent changes, create separate commits where appropriate.

### Breaking Changes and Footers

Mark breaking changes with `!` immediately after the scope and explain the impact in a `BREAKING CHANGE:` footer.

Example:

```text
feat(api)!: replace legacy authentication endpoints

Replace the legacy authentication flow with the new token-based
authentication system and update the affected request handlers.

BREAKING CHANGE: Legacy authentication endpoints are no longer supported.
```

Only include footers when relevant. Do not invent issue references, authorship details, or other metadata.

### Commit Examples

**Feature**

```text
feat(scheduler): add at-mode prewarm and hot phases

Introduce prewarm and hot execution phases for AT-mode scheduling
to improve mint readiness and execution timing. Prepare scheduled
tasks ahead of their target time and transition them into the hot
phase for faster execution.
```

**Bug fix**

```text
fix(mints): handle broadcast lag and clarify reverts

Account for delayed transaction broadcasts and improve revert
messages to make failed mint attempts easier to diagnose. Handle
transient broadcast issues without masking actual transaction failures.
```

**Refactoring**

```text
refactor(api): simplify request validation

Consolidate duplicated validation logic into shared utilities to
improve consistency and reduce maintenance overhead without
changing existing API behavior.
```

**Performance**

```text
perf(indexer): optimize event processing

Reduce redundant database queries during event processing by
reusing fetched records and improving batch handling. This lowers
unnecessary database load during high-volume indexing.
```

**Tests**

```text
test(scheduler): cover delayed job execution

Add test coverage for delayed execution, retry behavior, and
scheduler state transitions to verify expected behavior under
timing-related edge cases.
```

**Documentation**

```text
docs(api): document authentication endpoints

Document the authentication endpoints, required request parameters,
and response formats to make API integration easier.
```

**Maintenance**

```text
chore(deps): update project dependencies

Update project dependencies to their compatible versions and
refresh the lockfile to incorporate the corresponding package changes.
```

### Pre-Commit Checklist

Before creating any commit, verify that:

- [ ] The staged diff has been inspected.
- [ ] The commit contains one logical, cohesive change.
- [ ] The type accurately represents the change.
- [ ] The scope identifies the affected module.
- [ ] The subject is lowercase, imperative, concise, and specific.
- [ ] A blank line separates the subject and body.
- [ ] The body is one concise paragraph, not bullet points.
- [ ] The message describes only what is actually being committed.
- [ ] Any breaking changes are clearly documented.

**Non-negotiable:** Never generate a commit message without first inspecting the exact changes being committed. Accuracy takes priority over making the message sound impressive.
