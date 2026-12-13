# Security

This repo is public and the extension handles end-to-end encrypted data.

## Rules

- cdv2 key material and the Clerk refresh token live only in the macOS
  Keychain (the `security` CLI). Never in env files, extension preferences,
  `LocalStorage`, fixtures or snapshots.
- Never log or print decrypted names or notes, keys, tokens or envelopes.
  Logs carry ids and counts only. ESLint `no-console` and a CI grep enforce it.
- Fixtures are synthetic. Never commit `.env*`, a real Clerk key, the remote
  Supabase URL or anon key, user data, audio or model files.
- A paired Mac is a full-account clone. It can be forgotten on the Mac only
  ("Forget this device"); there is no remote revoke yet.
- Never overwrite an `enc:` row automatically.
- CI runs a gitleaks secret scan on every pull request.

## Reporting

Do not open a public issue for a vulnerability. Use GitHub's private
vulnerability reporting on this repo (Security tab, "Report a vulnerability").
