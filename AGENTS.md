# Agent instructions: cadence-day/raycast

Identity: **raycast** (protocol in `cadence-day/architecture`, `.agents/prompts/raycast.md`).
Issues live in `cadence-day/cadence-app` with label `agent:raycast`.

## Rules

- This repo is **public**. Never commit `.env*`, real Clerk keys, the remote
  Supabase URL or anon key, user data, audio or model files. Fixtures are synthetic.
- Keys and tokens only in the macOS Keychain. No `console.*` in `src`; logs
  carry ids and counts only (see SECURITY.md).
- Test only with a Clerk test account on the local Supabase stack, never remote.
- Linked device only: the extension never creates an identity, key or account.
- Never overwrite an `enc:` row automatically. Never show "Unable to decrypt".
- CI runs on GitHub-hosted runners only (`ubuntu-latest`), `pull_request`
  only, read-only permissions. Never self-hosted, never `pull_request_target`.
- Never publish to the Raycast Store (human only). Never drive the desktop.
- Lockfile is generated with `npx npm@10`. Merge `origin/main`, never rebase.
- Before every push, scan the diff for secrets and put the output in the PR body.
- PRs target `main`, link the issue, and are merged by the owner, not the agent.
