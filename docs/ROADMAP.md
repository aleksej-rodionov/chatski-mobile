# Chatski Mobile Roadmap

Status values: `todo`, `in progress`, `done`, `blocked`.

| #   | Status      | Task                                                                                 |
| --- | ----------- | ------------------------------------------------------------------------------------ |
| 1   | done        | Project baseline: clean the Expo template, document commands, add project scripts    |
| 2   | done        | Code quality: ESLint flat config, Prettier, formatting and typecheck scripts         |
| 3   | done        | Environment configuration: typed API URL and HTTP-to-WebSocket URL handling          |
| 4   | done        | Testing foundation: Jest, React Native Testing Library, fixtures and API mocks       |
| 5   | done        | Domain contracts: user, conversation, participant, message, cursor and API error     |
| 6   | in progress | REST client: JSON/204 handling, query parameters, cancellation and normalized errors |
| 7   | todo        | Secure session storage with Expo SecureStore                                         |
| 8   | todo        | Single-flight refresh-token rotation and authenticated request retry                 |
| 9   | todo        | Auth navigation shell with bootstrap and protected routes                            |
| 10  | todo        | Registration, resend verification and verify-email deep link                         |
| 11  | todo        | Login, logout, forgot password and reset-password deep link                          |
| 12  | todo        | Current profile, username update and user search                                     |
| 13  | todo        | Direct conversation creation and conversation list                                   |
| 14  | todo        | Message history with cursor pagination and deleted-message rendering                 |
| 15  | todo        | WebSocket transport, validation, reconnect and lifecycle handling                    |
| 16  | todo        | Optimistic durable outbox with idempotent retry and REST fallback                    |
| 17  | todo        | Realtime query-cache reconciliation and post-reconnect refetch                       |
| 18  | todo        | Read state and unread-count reconciliation                                           |
| 19  | todo        | Group conversations, participant management and leaving a group                      |
| 20  | todo        | Production hardening: boundaries, diagnostics, accessibility, performance and CI     |

## Working rule

The linked GitHub issue owns detailed acceptance criteria. This file tracks only ordering and
cross-task status; do not duplicate full issue descriptions here.

When a task is merged, mark it `done` and set the next task to `in progress` only when work has
actually started.
