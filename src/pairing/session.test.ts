import { x25519 } from "@noble/curves/ed25519.js";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { StoredIdentity } from "../api/cadence";
import { bytesToBase64 } from "../crypto/bytes";
import { pairingTopic } from "../crypto/pairingPayload";
import { joinAsPhone, MockPairingServer } from "./mockServer";
import { startPairing, STEP_TIMEOUT_MS, type PairingEvent } from "./session";

// Synthetic account and keys only.
const ACCOUNT = "user_synthetic";
const accountSecret = new Uint8Array(32).fill(31);
const published = [{ deviceId: "dev-phone", publicKey: bytesToBase64(x25519.getPublicKey(accountSecret)) }];
const identityPayload = {
  accountIdentity: { deviceId: "dev-phone", keys: [{ version: 1, secretKey: bytesToBase64(accountSecret) }] },
};

const flush = () => new Promise((r) => setTimeout(r, 0));
const keyFromUrl = (url: string) => {
  const b64 = new URLSearchParams(url.split("#")[1]).get("k")!.replace(/-/g, "+").replace(/_/g, "/");
  return new Uint8Array(Buffer.from(b64, "base64"));
};

function setup(opts: { published?: typeof published } = {}) {
  const server = new MockPairingServer();
  const events: PairingEvent[] = [];
  const saved: StoredIdentity[] = [];
  const session = startPairing({
    accountId: ACCOUNT,
    transport: server.transportFor(ACCOUNT),
    fetchPublished: async () => opts.published ?? published,
    save: async (identity) => void saved.push(identity),
    onEvent: (e) => events.push(e),
  });
  const waiting = async () => {
    await flush();
    const w = events.find((e) => e.type === "waiting") as Extract<PairingEvent, { type: "waiting" }>;
    const key = keyFromUrl(w.url);
    return { url: w.url, key, topic: pairingTopic(ACCOUNT, key) };
  };
  return { server, events, saved, session, waiting };
}

afterEach(() => vi.useRealTimers());

describe("pairing a Mac (new device) with the phone (primary)", () => {
  it("shows a QR, then the same safety number as the phone, and stores the identity only after both confirm", async () => {
    const { server, events, saved, session, waiting } = setup();
    const { url, key, topic } = await waiting();
    expect(url.startsWith("https://app.cadence.day/link?s=")).toBe(true);

    const phone = await joinAsPhone(server.transportFor(ACCOUNT), topic, key, identityPayload);
    await flush();
    const fp = events.find((e) => e.type === "fingerprint") as Extract<PairingEvent, { type: "fingerprint" }>;
    expect(fp.fingerprint).toBe(phone.fingerprint);

    await phone.confirmAndSend();
    await flush();
    expect(saved).toHaveLength(0); // nothing before the Mac's own confirmation

    session.confirmFingerprint();
    await flush();
    await flush();
    expect(saved).toEqual([
      {
        accountId: ACCOUNT,
        deviceId: "dev-phone",
        keys: identityPayload.accountIdentity.keys,
        legacyCdv1Key: undefined,
      },
    ]);
    expect(events.at(-1)).toEqual({ type: "complete" });
    expect(phone.completed).toBe(true);
  });

  it("never puts the secret key on the wire in the clear", async () => {
    const { server, session, waiting } = setup();
    const { key, topic } = await waiting();
    const phone = await joinAsPhone(server.transportFor(ACCOUNT), topic, key, identityPayload);
    await flush();
    session.confirmFingerprint();
    await phone.confirmAndSend();
    await flush();
    const wire = JSON.stringify(server.frames);
    expect(wire).not.toContain(identityPayload.accountIdentity.keys[0].secretKey);
    expect(wire).not.toContain("dev-phone");
  });

  it("refuses an identity that is not the account's published key, and saves nothing", async () => {
    const { server, events, saved, session, waiting } = setup({
      published: [{ deviceId: "dev-phone", publicKey: bytesToBase64(x25519.getPublicKey(new Uint8Array(32).fill(9))) }],
    });
    const { key, topic } = await waiting();
    const phone = await joinAsPhone(server.transportFor(ACCOUNT), topic, key, identityPayload);
    await flush();
    session.confirmFingerprint();
    await phone.confirmAndSend();
    await flush();
    await flush();
    expect(saved).toHaveLength(0);
    expect(events.at(-1)).toMatchObject({ type: "error", code: "not-published" });
  });

  it("never mints: a payload without an account identity fails", async () => {
    const { server, events, saved, session, waiting } = setup();
    const { key, topic } = await waiting();
    const phone = await joinAsPhone(server.transportFor(ACCOUNT), topic, key, {});
    await flush();
    session.confirmFingerprint();
    await phone.confirmAndSend();
    await flush();
    expect(saved).toHaveLength(0);
    expect(events.at(-1)).toMatchObject({ type: "error", code: "no-identity" });
  });

  it("aborts when a second, different device says hello", async () => {
    const { server, events, waiting } = setup();
    const { key, topic } = await waiting();
    await joinAsPhone(server.transportFor(ACCOUNT), topic, key, identityPayload);
    await flush();
    await joinAsPhone(server.transportFor(ACCOUNT), topic, key, identityPayload);
    await flush();
    expect(events.at(-1)).toMatchObject({ type: "error", code: "peer-conflict" });
  });

  it("stops after three bad messages", async () => {
    const { server, events, waiting } = setup();
    const { key, topic } = await waiting();
    const phone = await joinAsPhone(server.transportFor(ACCOUNT), topic, key, identityPayload);
    await flush();
    for (let i = 0; i < 3; i++) await phone.sendRaw("payload", { senderPublicKey: "nope", envelope: {} });
    await flush();
    expect(events.at(-1)).toMatchObject({ type: "error", code: "too-many-attempts" });
  });

  it("is refused a topic of another account (server RLS)", async () => {
    const server = new MockPairingServer();
    await expect(
      server.transportFor("user_other").join(`pairing:${ACCOUNT}:${"ab".repeat(20)}`, { onMessage: () => undefined }),
    ).rejects.toThrow();
  });

  it("reports a refused channel", async () => {
    const events: PairingEvent[] = [];
    startPairing({
      accountId: ACCOUNT,
      transport: { join: async () => Promise.reject(new Error("refused")) },
      fetchPublished: async () => published,
      save: async () => undefined,
      onEvent: (e) => events.push(e),
    });
    await flush();
    expect(events).toEqual([expect.objectContaining({ type: "error", code: "channel" })]);
  });

  it("times out when nobody answers, and the phone's rejection ends the session", async () => {
    vi.useFakeTimers();
    const { events, waiting } = setup();
    const p = waiting();
    await vi.advanceTimersByTimeAsync(1);
    await p;
    await vi.advanceTimersByTimeAsync(STEP_TIMEOUT_MS + 1);
    expect(events.at(-1)).toMatchObject({ type: "error", code: "timeout" });

    vi.useRealTimers();
    const second = setup();
    const w = await second.waiting();
    const phone = await joinAsPhone(second.server.transportFor(ACCOUNT), w.topic, w.key, identityPayload);
    await phone.sendRaw("abort", {});
    await flush();
    expect(second.events.at(-1)).toMatchObject({ type: "error", code: "rejected" });
  });
});
