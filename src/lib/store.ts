/**
 * What a paired Mac keeps, all in the Keychain (two items):
 * - `clerk-session`: the Clerk client token, session id and user id;
 * - `identity`: the account's cdv2 identity (every retained version) and the
 *   legacy cdv1 key if the phone sent one.
 * Each item is base64(JSON). Nothing goes to LocalStorage, Cache or disk.
 */
import type { ClerkSession } from "../api/clerk";
import type { StoredIdentity } from "../api/cadence";
import { isWellFormedIdentity } from "../crypto/identityCheck";
import { Keychain } from "./keychain";

const SESSION_ITEM = "clerk-session";
const IDENTITY_ITEM = "identity";

const encode = (value: unknown) => Buffer.from(JSON.stringify(value), "utf8").toString("base64");
function decode<T>(value: string | null): T | null {
  if (!value) return null;
  try {
    return JSON.parse(Buffer.from(value, "base64").toString("utf8")) as T;
  } catch {
    return null;
  }
}

export class Store {
  constructor(private readonly keychain = new Keychain()) {}

  async session(): Promise<ClerkSession | null> {
    const s = decode<ClerkSession>(await this.keychain.get(SESSION_ITEM));
    return s && s.clientToken && s.sessionId && s.userId ? s : null;
  }

  saveSession(session: ClerkSession): Promise<void> {
    return this.keychain.set(SESSION_ITEM, encode(session));
  }

  async identity(): Promise<StoredIdentity | null> {
    const id = decode<StoredIdentity>(await this.keychain.get(IDENTITY_ITEM));
    return id && typeof id.accountId === "string" && isWellFormedIdentity(id) ? id : null;
  }

  saveIdentity(identity: StoredIdentity): Promise<void> {
    return this.keychain.set(IDENTITY_ITEM, encode(identity));
  }

  /** Signs out on this Mac only; the key stays, so signing in again needs no new pairing. */
  forgetSession(): Promise<void> {
    return this.keychain.delete(SESSION_ITEM);
  }

  /** "Forget this device": both items go. The account and the phone are untouched. */
  async forget(): Promise<void> {
    await this.keychain.delete(IDENTITY_ITEM);
    await this.keychain.delete(SESSION_ITEM);
  }
}
