# Chatski Mobile

Mobile client for Chatski, built with React Native, TypeScript, Expo SDK 57, and Expo Router.

## Requirements

- Node.js 22.13+ or 24.3+ (LTS releases)
- npm
- An Android emulator, iOS Simulator, or physical device

## Setup

Install dependencies:

```bash
npm install
```

This also installs the Lefthook Git hooks. If hooks need to be restored manually, run:

```bash
npm run prepare
```

Create the local environment file and set the backend URL to the address reachable from your
simulator or physical device:

```bash
cp .env.example .env
```

Start the Expo development server:

```bash
npm start
```

Run the app on a specific platform:

```bash
npm run android
npm run ios
```

Android and iOS commands require the corresponding local development tools. From the Expo
development server, you can also open the app on a physical device.

## Code quality

Run the code quality checks:

```bash
npm run lint
npm run format:check
npm test
npm run typecheck
```

Format supported project files:

```bash
npm run format
```

Before every commit, Lefthook runs the Prettier check, ESLint with zero warnings allowed, and the
TypeScript typecheck in parallel. Run the hook manually with:

```bash
npx lefthook run pre-commit --all-files
```

## Testing

Run the Jest test suite once:

```bash
npm test
```

Run tests in watch mode while developing:

```bash
npm run test:watch
```

Keep tests next to the code they cover using the `*.test.ts` or `*.test.tsx` suffix. Shared test
setup, fixtures, and API mock helpers live under `test/`. Prefer behavior-focused tests for
critical flows over snapshots or coverage targets.

## Project structure

- `src/app` — Expo Router route files
- `assets` — application icons and splash screen
- `test` — shared test setup, fixtures, and API mock helpers
- `docs/PROJECT.md` — product, backend, and architecture decisions
- `docs/ROADMAP.md` — implementation order and current progress

See [project context](docs/PROJECT.md) and the [roadmap](docs/ROADMAP.md) before starting a task.
