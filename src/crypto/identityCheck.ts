/**
 * Ported from cadence-app `features/encryption/db/pairedIdentityCheck.ts` (#2489).
 * A received account identity is adopted only when one of its versions
 * derives to an active published row with the same device id.
 */
import { x25519 } from "@noble/curves/ed25519.js";

import { base64ToBytes, bytesToBase64 } from "./bytes";

export type PairedIdentityVerdict = { ok: true } | { ok: false; reason: "no-published-key" | "mismatch" | "malformed" };

export type PublishedIdentityRow = { deviceId: string; publicKey: string };

export type ReceivedIdentity = {
  deviceId: string;
  keys: Array<{ version: number; secretKey: string }>;
};

export function isWellFormedIdentity(identity: unknown): identity is ReceivedIdentity {
  const candidate = identity as ReceivedIdentity | null;
  if (!candidate || typeof candidate.deviceId !== "string" || candidate.deviceId.length === 0) return false;
  if (!Array.isArray(candidate.keys) || candidate.keys.length === 0) return false;
  const versions = new Set<number>();
  for (const key of candidate.keys) {
    if (!Number.isInteger(key?.version) || key.version < 1 || versions.has(key.version)) return false;
    versions.add(key.version);
    if (typeof key.secretKey !== "string") return false;
    try {
      if (base64ToBytes(key.secretKey).length !== 32) return false;
    } catch {
      return false;
    }
  }
  return true;
}

export function verifyPairedIdentity(
  identity: unknown,
  published: readonly PublishedIdentityRow[],
): PairedIdentityVerdict {
  if (!isWellFormedIdentity(identity)) return { ok: false, reason: "malformed" };
  if (published.length === 0) return { ok: false, reason: "no-published-key" };
  const rows = published.filter((row) => row.deviceId === identity.deviceId);
  const derived = identity.keys.map((key) => bytesToBase64(x25519.getPublicKey(base64ToBytes(key.secretKey))));
  return rows.some((row) => derived.includes(row.publicKey)) ? { ok: true } : { ok: false, reason: "mismatch" };
}
