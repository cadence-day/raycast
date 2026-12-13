# Cadence for Raycast

A Raycast extension for [Cadence](https://cadence.day): see your day, record the
current hour and add notes without opening the app.

**Status: scaffold.** Every command (My Day, Activities, Notes, Add Note,
Record Hour, Stats) shows a "Not paired yet" state. There is no sign-in, no
network access, no Keychain access and no data in this build. Tracking issue:
`cadence-day/cadence-app#2596`.

## Decisions (owner rulings, 2026-12-13)

- **Sign-in:** Clerk OAuth with PKCE. The refresh token lives in the macOS
  Keychain; Raycast storage holds only a short-lived access token.
- **Keys:** key material is stored in the macOS Keychain only. Never in env
  files, preferences or `LocalStorage`.
- **Forget this device** is the only way out for now. There is no remote
  revoke from the phone yet, and the copy says so.
- **A paired Mac is a full-account clone.** The pairing confirm screen names
  it as such.
- **Private install.** No Raycast Store listing. Install with `npm run dev`
  (`ray develop`).
- A note written in Raycast reaches an iPhone on its next pull.

## Run it

Requires macOS, Raycast, Node 22 and npm 10.

```bash
npm ci
npm run dev        # ray develop: loads the extension into Raycast
```

Checks: `npm run lint`, `npm run typecheck`, `npm test`, `npm run check:console`,
`npm run build`.

## Layout

- `src/commands/*`: one file per command (stubs).
- `src/components/NotPaired.tsx`: the shared empty state.
- `src/lib/`: `empty-state` (pure, tested); `auth`, `keychain`, `pairing`,
  `graphql` are TODO placeholders with no logic.

See [SECURITY.md](SECURITY.md) and [AGENTS.md](AGENTS.md). MIT licensed.

## Notes on tooling

`npm run lint` runs ESLint (Raycast config, `no-console` as an error) and
Prettier directly. `ray lint` also validates the manifest `author` against a
registered Raycast account, which this org does not have yet, so it is not used
in CI; the owner sets `author` before any `ray lint` run.
