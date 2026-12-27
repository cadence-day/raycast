/**
 * The app's device-pairing crypto, ported byte for byte from cadence-app
 * `shared/crypto/social/pairing.ts` (X25519, HKDF-SHA256, AES-256-GCM).
 * The two sides must agree exactly, so nothing here may drift from the app.
 */
import { gcm } from "@noble/ciphers/aes.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";

import { base64ToBytes, bytesToBase64, concatBytes, randomBytes } from "./bytes";

const GCM_IV_LENGTH = 12;
const HKDF_PAIRING_INFO = "cadence-device-pairing-v1";

export type PairingKeypair = { secretKey: Uint8Array; publicKey: Uint8Array };
export type PairingPayloadEnvelope = { iv: string; ciphertext: string };

export function createPairingEphemeralKeypair(): PairingKeypair {
  const secretKey = randomBytes(32);
  return { secretKey, publicKey: x25519.getPublicKey(secretKey) };
}

/** Order-independent so both sides agree without a role. */
function sortedPublicKeys(a: Uint8Array, b: Uint8Array): [Uint8Array, Uint8Array] {
  return bytesToBase64(a) <= bytesToBase64(b) ? [a, b] : [b, a];
}

function contextBytes(a: Uint8Array, b: Uint8Array): Uint8Array {
  return new TextEncoder().encode(JSON.stringify([bytesToBase64(a), bytesToBase64(b)]));
}

export function computePairingKey(
  mySecretKey: Uint8Array,
  myPublicKey: Uint8Array,
  theirPublicKey: Uint8Array,
): Uint8Array {
  const shared = x25519.getSharedSecret(mySecretKey, theirPublicKey);
  const [a, b] = sortedPublicKeys(myPublicKey, theirPublicKey);
  const info = new TextEncoder().encode(HKDF_PAIRING_INFO + JSON.stringify([bytesToBase64(a), bytesToBase64(b)]));
  const key = hkdf(sha256, shared, undefined, info, 32);
  shared.fill(0);
  return key;
}

/** The phone's side. The extension never sends a payload; tests use it to play the phone. */
export function encryptPairingPayload(
  payload: unknown,
  pairingKey: Uint8Array,
  myPublicKey: Uint8Array,
  theirPublicKey: Uint8Array,
): PairingPayloadEnvelope {
  const [a, b] = sortedPublicKeys(myPublicKey, theirPublicKey);
  const iv = randomBytes(GCM_IV_LENGTH);
  const pt = new TextEncoder().encode(JSON.stringify(payload));
  const ciphertext = gcm(pairingKey, iv, contextBytes(a, b)).encrypt(pt);
  return { iv: bytesToBase64(iv), ciphertext: bytesToBase64(ciphertext) };
}

export function decryptPairingPayload<T>(
  envelope: PairingPayloadEnvelope,
  pairingKey: Uint8Array,
  myPublicKey: Uint8Array,
  theirPublicKey: Uint8Array,
): T {
  const [a, b] = sortedPublicKeys(myPublicKey, theirPublicKey);
  const pt = gcm(pairingKey, base64ToBytes(envelope.iv), contextBytes(a, b)).decrypt(
    base64ToBytes(envelope.ciphertext),
  );
  return JSON.parse(new TextDecoder().decode(pt)) as T;
}

/** The 6×5-digit safety number both screens show. */
export function computePairingFingerprint(publicKeyA: Uint8Array, publicKeyB: Uint8Array): string {
  const [a, b] = sortedPublicKeys(publicKeyA, publicKeyB);
  const hash = sha256(concatBytes(a, b));
  const groups: string[] = [];
  for (let i = 0; i < 12; i += 2) groups.push(String((hash[i] << 8) | hash[i + 1]).padStart(5, "0"));
  return groups.join(" ");
}
