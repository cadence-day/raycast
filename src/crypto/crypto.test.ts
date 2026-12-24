import { x25519 } from "@noble/curves/ed25519.js";
import { describe, expect, it } from "vitest";

import { base64ToBytes, bytesToBase64 } from "./bytes";
import { decryptCdv2, encryptCdv2, encryptCdv2V2ForTests, readCdv2Sender } from "./envelope";
import { verifyPairedIdentity } from "./identityCheck";
import {
  computePairingFingerprint,
  computePairingKey,
  createPairingEphemeralKeypair,
  decryptPairingPayload,
  encryptPairingPayload,
} from "./pairing";
import { buildPairingUrl, encodeManualCode, pairingTopic } from "./pairingPayload";

// Synthetic keys only.
const fixed = (byte: number) => new Uint8Array(32).fill(byte);
const keypair = (byte: number) => ({ secretKey: fixed(byte), publicKey: x25519.getPublicKey(fixed(byte)) });

describe("pairing crypto", () => {
  it("derives the same key on both sides and round-trips a payload", () => {
    const mac = createPairingEphemeralKeypair();
    const phone = createPairingEphemeralKeypair();
    const k1 = computePairingKey(mac.secretKey, mac.publicKey, phone.publicKey);
    const k2 = computePairingKey(phone.secretKey, phone.publicKey, mac.publicKey);
    expect(bytesToBase64(k1)).toBe(bytesToBase64(k2));
    const env = encryptPairingPayload({ hello: "synthetic" }, k2, phone.publicKey, mac.publicKey);
    expect(decryptPairingPayload(env, k1, mac.publicKey, phone.publicKey)).toEqual({ hello: "synthetic" });
  });

  it("refuses a payload under another key", () => {
    const mac = keypair(1);
    const phone = keypair(2);
    const attacker = keypair(3);
    const k = computePairingKey(attacker.secretKey, attacker.publicKey, mac.publicKey);
    const env = encryptPairingPayload({ x: 1 }, k, attacker.publicKey, mac.publicKey);
    const mine = computePairingKey(mac.secretKey, mac.publicKey, phone.publicKey);
    expect(() => decryptPairingPayload(env, mine, mac.publicKey, phone.publicKey)).toThrow();
  });

  it("shows the same 6×5-digit safety number whatever the order", () => {
    const a = keypair(4).publicKey;
    const b = keypair(5).publicKey;
    const f = computePairingFingerprint(a, b);
    expect(f).toMatch(/^\d{5}( \d{5}){5}$/);
    expect(computePairingFingerprint(b, a)).toBe(f);
  });
});

describe("pairing payload", () => {
  const pk = keypair(6).publicKey;

  it("puts the key in the URL fragment only", () => {
    const url = buildPairingUrl(pk, "AAAAAAAAAAAAAAAAAAAAAA");
    expect(url.startsWith("https://app.cadence.day/link?s=AAAAAAAAAAAAAAAAAAAAAA#k=")).toBe(true);
    expect(url.split("#")[0]).not.toContain(bytesToBase64(pk).slice(0, 10));
  });

  it("encodes the manual code as 52 Crockford chars in groups of four", () => {
    const code = encodeManualCode(pk);
    expect(code.replace(/-/g, "")).toHaveLength(52);
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{1,4})+$/);
    expect(encodeManualCode(new Uint8Array(32))).toBe("0000-".repeat(12) + "0000");
  });

  it("names the account and 40 hex of the key in the topic, and refuses a ':' id", () => {
    expect(pairingTopic("user_abc", new Uint8Array(32).fill(0xab))).toBe(`pairing:user_abc:${"ab".repeat(20)}`);
    expect(() => pairingTopic("user:other", pk)).toThrow();
  });
});

describe("published identity check", () => {
  const account = keypair(7);
  const row = { deviceId: "dev-1", publicKey: bytesToBase64(account.publicKey) };
  const identity = { deviceId: "dev-1", keys: [{ version: 1, secretKey: bytesToBase64(account.secretKey) }] };

  it("accepts the published identity", () => {
    expect(verifyPairedIdentity(identity, [row])).toEqual({ ok: true });
  });

  it("refuses another key, another device id, no row, and malformed input", () => {
    const other = { deviceId: "dev-1", keys: [{ version: 1, secretKey: bytesToBase64(fixed(8)) }] };
    expect(verifyPairedIdentity(other, [row])).toEqual({ ok: false, reason: "mismatch" });
    expect(verifyPairedIdentity({ ...identity, deviceId: "dev-2" }, [row])).toEqual({ ok: false, reason: "mismatch" });
    expect(verifyPairedIdentity(identity, [])).toEqual({ ok: false, reason: "no-published-key" });
    expect(verifyPairedIdentity({ deviceId: "dev-1", keys: [] }, [row]).ok).toBe(false);
    expect(verifyPairedIdentity({ deviceId: "dev-1", keys: [{ version: 1, secretKey: "short" }] }, [row]).ok).toBe(
      false,
    );
    expect(verifyPairedIdentity(undefined, [row]).ok).toBe(false);
  });
});

describe("cdv2 envelopes", () => {
  const me = keypair(9);
  const self = { uid: "user_synthetic", did: "dev-1", secretKey: me.secretKey };
  const recipient = { uid: self.uid, did: self.did, publicKey: me.publicKey };
  const resolve = async () => [me.publicKey];

  it("round-trips a v:1 envelope sealed to this identity", async () => {
    const env = encryptCdv2("Synthetic activity", self, [recipient]);
    expect(env.startsWith("cdv2:")).toBe(true);
    expect(readCdv2Sender(env)).toEqual({ uid: "user_synthetic", did: "dev-1" });
    await expect(decryptCdv2(env, [self], resolve)).resolves.toBe("Synthetic activity");
  });

  it("opens a v:2 envelope", async () => {
    const env = encryptCdv2V2ForTests("Synthetic v2", self, [{ uid: self.uid, publicKey: me.publicKey }]);
    await expect(decryptCdv2(env, [self], resolve)).resolves.toBe("Synthetic v2");
  });

  it("tries every retained version (rotation)", async () => {
    const old = keypair(10);
    const oldSelf = { ...self, secretKey: old.secretKey };
    const env = encryptCdv2("Before rotation", oldSelf, [{ ...recipient, publicKey: old.publicKey }]);
    await expect(decryptCdv2(env, [self, oldSelf], async () => [me.publicKey, old.publicKey])).resolves.toBe(
      "Before rotation",
    );
  });

  it("fails closed for a foreign identity, a tampered envelope and a non-cdv2 value", async () => {
    const env = encryptCdv2("Secret", self, [recipient]);
    const stranger = { ...self, secretKey: fixed(11) };
    await expect(decryptCdv2(env, [stranger], resolve)).rejects.toThrow();
    const json = JSON.parse(Buffer.from(env.slice(5), "base64").toString());
    json.ct = bytesToBase64(base64ToBytes(json.ct).map((b: number) => b ^ 1));
    const tampered = "cdv2:" + Buffer.from(JSON.stringify(json)).toString("base64");
    await expect(decryptCdv2(tampered, [self], resolve)).rejects.toThrow();
    await expect(decryptCdv2("enc:abc", [self], resolve)).rejects.toThrow();
  });

  it("never puts the plaintext in an error message", async () => {
    const env = encryptCdv2("Do not leak me", self, [recipient]);
    await decryptCdv2(env, [{ ...self, secretKey: fixed(12) }], resolve).catch((e: Error) => {
      expect(e.message).not.toContain("Do not leak me");
    });
  });
});
