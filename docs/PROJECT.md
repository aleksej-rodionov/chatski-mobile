# Chatski Mobile Project Context

## Product

Chatski Mobile is a production-quality portfolio messenger client built with React Native,
TypeScript, and Expo SDK 58.

Backend source of truth:
`/Users/alexeyrodionov/Documents/GitHub/chatski-backend`

The backend code, schemas, and tests take precedence over `API.md` and Postman if they disagree.
Never invent API endpoints or response fields.

## Current platform baseline

- Supported platforms: Android and iOS. Web is not a supported target.
- Expo 58
- React Native 0.88
- React 19.3
- TypeScript strict mode
- Expo Router with routes under `src/app`
- App identifier: `com.godzilo.chatski` for iOS and Android
- Release builds use EAS profiles in `eas.json`; their API URL is `https://chatski.godzilo.com`
- Development branch: `dev`
- Feature branches and pull requests target `dev`

Read the exact Expo 58 documentation at
https://docs.expo.dev/versions/v58.0.0/ before writing code.

## Architecture decisions

- `src/app` contains route files only.
- Separate transport DTOs, domain models, server state, navigation, and UI.
- Use Expo Router protected routes for authenticated navigation.
- Use TanStack Query for REST server state and cursor pagination.
- Start without Redux or Zustand. Add a client-state library only for demonstrated complexity.
- Use a small typed `fetch` wrapper for REST.
- Use Zod at untrusted boundaries such as REST responses, WebSocket events, and environment config.
- Store access and refresh tokens in `expo-secure-store`.
- Store only non-secret settings and the durable outgoing-message queue in AsyncStorage.
- Refresh tokens rotate. Concurrent 401 responses must share one refresh operation.
- WebSocket reconnect must use exponential backoff with jitter and account for network/AppState.
- After reconnect, refetch relevant REST data because the backend has no event replay cursor.
- Keep abstractions local until a second real use case justifies extracting them.

## Backend invariants

- REST and WebSocket auth use `Authorization: Bearer <accessToken>`; `/ws` ignores query tokens.
- The server closes `/ws` with code `4001` when the access token expires or the password is reset;
  the client must refresh the token before reconnecting.
- Errors use `{ error: { code, message, requestId } }`.
- Login requires a verified email.
- `clientMessageId` is a client-generated UUID and is idempotent per sender.
- Retrying a message must reuse its original `clientMessageId`.
- A new WebSocket send is confirmed by `message.created`, not by a separate ACK.
- `message.ack` is emitted for a deduplicated WebSocket send.
- Message history uses the pair `beforeCreatedAt` and `beforeId` as its cursor.
- Other users' email addresses are not exposed in search or conversation DTOs.

## Definition of done

Each implementation task should:

- be linked to a GitHub issue;
- live in its own branch and PR targeting `dev`;
- include proportionate tests;
- pass formatting, lint, typecheck, tests, and relevant Expo checks;
- update `docs/ROADMAP.md` when status or sequencing changes;
- avoid unrelated refactors.
