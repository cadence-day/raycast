/**
 * What the pairing QR and the typed code carry, ported from cadence-app
 * `features/encryption/db/pairingPayload.ts` and `pairingChannel.ts`.
 * The ephemeral public key rides in the URL fragment, never sent to a server.
 */
import { bytesToBase64Url, bytesToHex, randomBytes } from "./bytes";

export const PAIRING_LINK = "https://app.cadence.day/link";
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const TOPIC_HEX_CHARS = 40;
/** Clerk ids never contain ':'; anything else would let a topic name a second account. */
const CLERK_USER_ID = /^[A-Za-z0-9_-]+$/;

export function newPairingSessionId(): string {
  return bytesToBase64Url(randomBytes(16));
}

export function buildPairingUrl(publicKey: Uint8Array, sessionId: string): string {
  return `${PAIRING_LINK}?s=${sessionId}#k=${bytesToBase64Url(publicKey)}`;
}

/** The same 32-byte key in Crockford base32: 52 characters in groups of four. */
export function encodeManualCode(publicKey: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of publicKey) {
    value = ((value << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += CROCKFORD[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += CROCKFORD[(value << (5 - bits)) & 31];
  return out.match(/.{1,4}/g)!.join("-");
}

/** `pairing:<account id>:<first 40 hex of the new device's ephemeral public key>`. */
export function pairingTopic(accountId: string, newDevicePublicKey: Uint8Array): string {
  if (!CLERK_USER_ID.test(accountId)) throw new Error("Invalid account id for a pairing topic");
  return `pairing:${accountId}:${bytesToHex(newDevicePublicKey).slice(0, TOPIC_HEX_CHARS)}`;
}
