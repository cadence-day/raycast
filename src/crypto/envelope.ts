/**
 * cdv2 envelopes, ported from cadence-app `shared/crypto/social/envelope.ts`.
 * Opens `v:1` (per-device recipients) and `v:2` (per-account recipients).
 * Seals `v:1` only, the format the app writes today (used by tests now and
 * by Add Note later). Never returns or throws plaintext, keys or envelopes.
 */
import { gcm } from "@noble/ciphers/aes.js";
import { x25519 } from "@noble/curves/ed25519.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";

import { base64ToBytes, bytesToBase64, concatBytes, randomBytes } from "./bytes";

export const CDV2_PREFIX = "cdv2:";
const WRAP_INFO_V1 = "cadence-cdv2-wrap-v1";
const WRAP_INFO_V2 = "cadence-cdv2-wrap-v2";
const GCM_IV_LENGTH = 12;

export type Cdv2Identity = { uid: string; did: string; secretKey: Uint8Array };
export type Cdv2RecipientKey = { uid: string; did: string; publicKey: Uint8Array };
export type Cdv2SenderRef = { uid: string; did?: string };
/** Every public key the claimed sender may have sealed with; each is tried in turn. */
export type SenderKeyResolver = (sender: Cdv2SenderRef) => Promise<Uint8Array[]>;

type Recipient = { uid: string; did?: string; kv?: number; wiv: string; wck: string };
type Envelope = { v: 1 | 2; eph: string; iv: string; ct: string; sender: Cdv2SenderRef; recipients: Recipient[] };

export function isCdv2(value: unknown): value is string {
  return typeof value === "string" && value.startsWith(CDV2_PREFIX);
}

function infoV1(senderUid: string, senderDid: string, recipientUid: string, recipientDid: string): Uint8Array {
  return new TextEncoder().encode(JSON.stringify([WRAP_INFO_V1, senderUid, senderDid, recipientUid, recipientDid]));
}

function infoV2(senderUid: string, recipientUid: string): Uint8Array {
  return new TextEncoder().encode(JSON.stringify([WRAP_INFO_V2, senderUid, recipientUid]));
}

const wrapKey = (ikm: Uint8Array, info: Uint8Array) => hkdf(sha256, ikm, undefined, info, 32);
const contentAad = (eph: Uint8Array, version: number) => concatBytes(new Uint8Array([version]), eph);

function parse(envelope: string): Envelope {
  if (!isCdv2(envelope)) throw new Error("Not a cdv2 envelope");
  let raw: Envelope;
  try {
    raw = JSON.parse(new TextDecoder().decode(base64ToBytes(envelope.slice(CDV2_PREFIX.length))));
  } catch {
    throw new Error("Malformed cdv2 envelope");
  }
  if (raw?.v !== 1 && raw?.v !== 2) throw new Error("Unsupported cdv2 envelope version");
  if (typeof raw.sender?.uid !== "string" || !Array.isArray(raw.recipients)) throw new Error("Malformed cdv2 envelope");
  return raw;
}

async function openWith(env: Envelope, self: Cdv2Identity, resolve: SenderKeyResolver): Promise<string> {
  const entry =
    env.v === 2
      ? env.recipients.find((r) => r.uid === self.uid)
      : env.recipients.find((r) => r.uid === self.uid && r.did === self.did);
  if (!entry) throw new Error("No recipient entry for this identity");
  const info =
    env.v === 2 ? infoV2(env.sender.uid, self.uid) : infoV1(env.sender.uid, env.sender.did ?? "", self.uid, self.did);
  const eph = base64ToBytes(env.eph);
  const senders = await resolve(env.v === 2 ? { uid: env.sender.uid } : env.sender);
  const ecdh1 = x25519.getSharedSecret(self.secretKey, eph);
  for (const senderKey of senders) {
    try {
      const ikm = concatBytes(ecdh1, x25519.getSharedSecret(self.secretKey, senderKey));
      const contentKey = gcm(wrapKey(ikm, info), base64ToBytes(entry.wiv), info).decrypt(base64ToBytes(entry.wck));
      const pt = gcm(contentKey, base64ToBytes(env.iv), contentAad(eph, env.v)).decrypt(base64ToBytes(env.ct));
      contentKey.fill(0);
      return new TextDecoder().decode(pt);
    } catch {
      // AES-GCM fails closed on a wrong key: try the next candidate.
    }
  }
  throw new Error("No sender key opened this envelope");
}

/** Tries every retained identity version (the device id never changes on rotation). */
export async function decryptCdv2(envelope: string, self: Cdv2Identity[], resolve: SenderKeyResolver): Promise<string> {
  const env = parse(envelope);
  if (self.length === 0) throw new Error("No cdv2 identity");
  for (const identity of self) {
    try {
      return await openWith(env, identity, resolve);
    } catch {
      // next version
    }
  }
  throw new Error("This identity cannot open the envelope");
}

/** The claimed sender, read without unwrapping. */
export function readCdv2Sender(envelope: string): Cdv2SenderRef {
  return parse(envelope).sender;
}

export function encryptCdv2(plaintext: string, sender: Cdv2Identity, recipients: Cdv2RecipientKey[]): string {
  const ephSecret = randomBytes(32);
  const eph = x25519.getPublicKey(ephSecret);
  const contentKey = randomBytes(32);
  const iv = randomBytes(GCM_IV_LENGTH);
  const ct = gcm(contentKey, iv, contentAad(eph, 1)).encrypt(new TextEncoder().encode(plaintext));
  const entries = recipients.map((r) => {
    const ikm = concatBytes(
      x25519.getSharedSecret(ephSecret, r.publicKey),
      x25519.getSharedSecret(sender.secretKey, r.publicKey),
    );
    const info = infoV1(sender.uid, sender.did, r.uid, r.did);
    const wiv = randomBytes(GCM_IV_LENGTH);
    const wck = gcm(wrapKey(ikm, info), wiv, info).encrypt(contentKey);
    return { uid: r.uid, did: r.did, wiv: bytesToBase64(wiv), wck: bytesToBase64(wck) };
  });
  ephSecret.fill(0);
  contentKey.fill(0);
  const env = {
    v: 1,
    eph: bytesToBase64(eph),
    iv: bytesToBase64(iv),
    ct: bytesToBase64(ct),
    sender: { uid: sender.uid, did: sender.did },
    recipients: entries,
  };
  return CDV2_PREFIX + bytesToBase64(new TextEncoder().encode(JSON.stringify(env)));
}

/** TEST-ONLY `v:2` writer, mirroring the app's `encryptCdv2AccountEnvelopeForTests`. */
export function encryptCdv2V2ForTests(
  plaintext: string,
  sender: { uid: string; secretKey: Uint8Array },
  recipients: Array<{ uid: string; publicKey: Uint8Array }>,
): string {
  const ephSecret = randomBytes(32);
  const eph = x25519.getPublicKey(ephSecret);
  const contentKey = randomBytes(32);
  const iv = randomBytes(GCM_IV_LENGTH);
  const ct = gcm(contentKey, iv, contentAad(eph, 2)).encrypt(new TextEncoder().encode(plaintext));
  const entries = recipients.map((r) => {
    const ikm = concatBytes(
      x25519.getSharedSecret(ephSecret, r.publicKey),
      x25519.getSharedSecret(sender.secretKey, r.publicKey),
    );
    const info = infoV2(sender.uid, r.uid);
    const wiv = randomBytes(GCM_IV_LENGTH);
    return {
      uid: r.uid,
      wiv: bytesToBase64(wiv),
      wck: bytesToBase64(gcm(wrapKey(ikm, info), wiv, info).encrypt(contentKey)),
    };
  });
  const env = {
    v: 2,
    eph: bytesToBase64(eph),
    iv: bytesToBase64(iv),
    ct: bytesToBase64(ct),
    sender: { uid: sender.uid },
    recipients: entries,
  };
  return CDV2_PREFIX + bytesToBase64(new TextEncoder().encode(JSON.stringify(env)));
}
