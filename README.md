# Cadence for Raycast

A Raycast extension for [Cadence](https://cadence.day): see your day, record the
current hour and add notes without opening the app.

**Status:** pairing works (Clerk sign-in, then a QR code scanned by Cadence on
your iPhone). **Log** and **Activities** read your data and decrypt it on this
Mac. Notes, Add Note, Record Hour and Stats are paired but not built yet
("Coming next"). Tracking issue: `cadence-day/cadence-app#2596`.

## How pairing works

1. **Sign in (Clerk).** Run **Pair with Cadence** (or any command), enter your
   email and the one-time code Clerk sends. The extension talks to Clerk's
   Frontend API in native mode, so it holds the same kind of session as the
   iPhone app; its short-lived session token is what Supabase accepts.
2. **Scan the QR code.** On your iPhone: Cadence > Settings > Encryption >
   Link new device, then scan the code Raycast shows (or type the code under
   it).
3. **Compare the numbers.** Both screens show the same six groups of digits.
   Choose **The Numbers Match** in Raycast, then **Confirm & link** on the
   phone.
4. The phone sends the account's encryption key, encrypted for this session
   only. Raycast checks it is your account's published key, then stores it in
   the macOS Keychain. Nothing is written if any check fails.

A paired Mac holds a full copy of your account key. Only this Mac can forget
it (**Forget This Device**, `⌘⇧⌫` in any command); the phone cannot revoke it
yet (`cadence-day/cadence-app#2597`). A one-step "QR only" sign-in needs an
app change (`cadence-day/cadence-app#3293`).

## Decisions

- **Sign-in:** Clerk email code through the Frontend API (native mode), not
  OAuth: a Clerk OAuth token is refused by Supabase by design.
- **Keys and sign-in:** the macOS Keychain only (service
  `day.cadence.raycast`, written through `security -i` on stdin, so no secret
  is ever in a process's arguments). Never env files, preferences,
  `LocalStorage` or disk.
- **Linked device only:** the extension never creates an identity, a key or an
  account. No key from the phone, no pairing.
- **Private install.** No Raycast Store listing.

## Run it

Requires macOS, Raycast, Node 22 and npm 10.

```bash
npm ci
npm run dev        # ray develop: loads the extension into Raycast
```

On first open Raycast asks for three preferences (private config, never
commit them):

| Preference               | Local testing value                                                               |
| ------------------------ | --------------------------------------------------------------------------------- |
| Supabase URL             | `http://127.0.0.1:54421`                                                          |
| Supabase Publishable Key | the local stack's anon key (`supabase status --workdir ~/cadence-local-supabase`) |
| Clerk Publishable Key    | the `pk_test_…` key of the app's development Clerk instance                       |

Checks: `npm run lint`, `npm run typecheck`, `npm test`, `npm run check:console`,
`npm run build`.

## Layout

- `src/crypto/`: ports of the app's pairing, payload, published-key check and
  cdv2 envelope code (`@noble`, pinned). Unit-tested.
- `src/api/`: Clerk Frontend API client, Supabase GraphQL client, the reads
  (published keys, timeslices, activities) with local decryption.
- `src/pairing/`: the new-device pairing session, its Realtime transport and an
  in-memory mock server plus a simulated phone for tests.
- `src/lib/`: Keychain, the stored session and identity, preferences, formatting.
- `src/components/`, `src/commands/`: the Raycast views.

See [SECURITY.md](SECURITY.md) and [AGENTS.md](AGENTS.md). MIT licensed.

## Notes on tooling

`npm run lint` runs ESLint (Raycast config, `no-console` as an error) and
Prettier directly. `ray lint` also validates the manifest `author` against a
registered Raycast account, which this org does not have yet, so it is not used
in CI; the owner sets `author` before any `ray lint` run.
