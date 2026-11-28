# Expo HAS CHANGED

Read the exact versioned docs at https://docs.expo.dev/versions/v58.0.0/ before writing any code.

# Project context

Before starting a task, read:

- `docs/PROJECT.md` for stable product, backend, and
  [architecture decisions](docs/PROJECT.md#architecture-decisions);
- the linked GitHub issue for task-specific requirements and acceptance criteria.

Keep these files concise. Update `docs/PROJECT.md` only when a durable project decision changes.

The backend at `/Users/alexeyrodionov/Documents/GitHub/chatski-backend` is the source of truth for
API contracts. Do not invent endpoints or fields.

# Definition of done

Each implementation task should:

- be linked to a GitHub issue;
- live in its own branch and PR targeting `dev`;
- include proportionate tests;
- pass all checks below;
- avoid unrelated refactors.

# Checks

```bash
npm run format:check
npm run lint
npm run typecheck
npm run test:ci
```

# Review guidelines

Issue:

- The PR covers every requirement of the linked issue, including its clarifications.
- Flag changes the issue does not require, including unrelated refactors.

Code:

- Follows the [architecture decisions](docs/PROJECT.md#architecture-decisions) and
  [backend invariants](docs/PROJECT.md#backend-invariants).
- Flag API endpoints or fields that the issue or backend contract does not justify.
- Tests prove the changed behavior; existing tests are not weakened or removed to make checks pass.
- No secrets, tokens, or other users' personal data in logs, AsyncStorage, or source code.
- Platform-specific behavior works on both Android and iOS.

Docs:

- `docs/PROJECT.md` is updated in the same PR when a durable project decision changes.
- `AGENTS.md` is updated when the workflow or checks change.
- Each rule lives in one place; flag guidance duplicated between `AGENTS.md` and `docs/PROJECT.md`.

# Addressing review comments

Verify each review comment against the code before fixing it; reply with the reason when it is not
valid.

# Git

Commit messages use the format `#<issue_number> <short commit name>`. Take the issue number from
the start of the current branch name.
