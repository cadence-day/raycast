/**
 * Wires the preferences, the Keychain and the Clerk client into what a
 * command needs. The Supabase URL, its publishable key and the Clerk
 * publishable key are entered once as extension preferences (not secrets,
 * but private config: never in this repo). Secrets stay in the Keychain.
 */
import { getPreferenceValues } from "@raycast/api";

import type { StoredIdentity } from "../api/cadence";
import { ClerkClient, frontendApiHost, type ClerkSession } from "../api/clerk";
import type { GraphqlConfig } from "../api/graphql";
import { Store } from "./store";

type Preferences = { supabaseUrl: string; supabaseKey: string; clerkPublishableKey: string };

export type Settings = { supabaseUrl: string; supabaseKey: string; clerkHost: string };

export function readSettings(): Settings {
  const p = getPreferenceValues<Preferences>();
  return {
    supabaseUrl: p.supabaseUrl.trim().replace(/\/+$/, ""),
    supabaseKey: p.supabaseKey.trim(),
    clerkHost: frontendApiHost(p.clerkPublishableKey),
  };
}

export const store = new Store();

/** A Clerk client resumed from the Keychain; a rotated client token is written back. */
export function clerkFor(settings: Settings, session: ClerkSession | null): ClerkClient {
  return new ClerkClient(settings.clerkHost, fetch, session?.clientToken ?? null);
}

export function tokenSource(settings: Settings, session: ClerkSession): () => Promise<string> {
  const clerk = clerkFor(settings, session);
  return async () => {
    const jwt = await clerk.sessionToken(session.sessionId);
    if (clerk.token && clerk.token !== session.clientToken) {
      session.clientToken = clerk.token;
      await store.saveSession(session).catch(() => undefined);
    }
    return jwt;
  };
}

export function graphqlConfig(settings: Settings, session: ClerkSession): GraphqlConfig {
  return {
    supabaseUrl: settings.supabaseUrl,
    supabaseKey: settings.supabaseKey,
    token: tokenSource(settings, session),
  };
}

export type Paired = { settings: Settings; session: ClerkSession; identity: StoredIdentity; config: GraphqlConfig };

export type PairingState =
  | { kind: "not-signed-in"; settings: Settings }
  | { kind: "signed-in"; settings: Settings; session: ClerkSession }
  | ({ kind: "paired" } & Paired);

export async function loadPairingState(): Promise<PairingState> {
  const settings = readSettings();
  const session = await store.session();
  if (!session) return { kind: "not-signed-in", settings };
  const identity = await store.identity();
  // An identity for another account than the signed-in one is never used.
  if (!identity || identity.accountId !== session.userId) return { kind: "signed-in", settings, session };
  return { kind: "paired", settings, session, identity, config: graphqlConfig(settings, session) };
}

/** "Forget this device": ends the Clerk session (best effort) and deletes both Keychain items. */
export async function forgetThisDevice(): Promise<void> {
  const session = await store.session().catch(() => null);
  if (session) {
    try {
      await clerkFor(readSettings(), session).signOut(session.sessionId);
    } catch {
      // forgetting never depends on the network
    }
  }
  await store.forget();
}
