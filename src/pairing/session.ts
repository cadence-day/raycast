/**
 * The Mac's side of the app's device linking: the "new device" of
 * cadence-app `deviceLinking.ts#startAsNewDevice` (#2489 hardening kept):
 * - the channel is private to the account (`pairing:<user>:<40 hex>`);
 * - the first `primary-hello` is the only peer; a different one aborts;
 * - nothing is adopted until the user confirms the safety number HERE;
 * - the received identity must be the account's published one;
 * - unlike the app, the Mac never mints an identity: no identity, no pairing;
 * - three bad messages abort; 2 minutes per human step, 5 minutes in all.
 * The ephemeral secret and the decrypted payload are wiped on every ending.
 */
import { base64ToBytes, sameBytes } from "../crypto/bytes";
import { verifyPairedIdentity, type PublishedIdentityRow, type ReceivedIdentity } from "../crypto/identityCheck";
import {
  computePairingFingerprint,
  computePairingKey,
  createPairingEphemeralKeypair,
  decryptPairingPayload,
  type PairingPayloadEnvelope,
} from "../crypto/pairing";
import { buildPairingUrl, encodeManualCode, newPairingSessionId, pairingTopic } from "../crypto/pairingPayload";
import type { StoredIdentity } from "../api/cadence";

export const STEP_TIMEOUT_MS = 2 * 60 * 1000;
export const MAX_SESSION_MS = 5 * 60 * 1000;
const MAX_BAD_MESSAGES = 3;

export type PairingErrorCode =
  "channel" | "peer-conflict" | "too-many-attempts" | "rejected" | "no-identity" | "not-published" | "failed";

export const PAIRING_MESSAGES: Record<PairingErrorCode | "timeout", string> = {
  channel: "Could not open the pairing channel. Check your connection and that you are signed in, then try again.",
  "peer-conflict": "Another device answered this code, so pairing stopped to keep your key safe. Start again.",
  "too-many-attempts": "Too many messages that were not from your phone. Pairing stopped. Start again.",
  rejected: "Pairing was cancelled on one of the devices.",
  "no-identity":
    "Your phone sent no account key. Open Cadence on the phone that already reads your data, then try again.",
  "not-published": "The key your phone sent is not your account's published key, so nothing was saved.",
  failed: "Pairing failed. Nothing was saved. Try again.",
  timeout: "The code expired. Start again.",
};

export type PairingEvent =
  | { type: "waiting"; url: string; manualCode: string }
  | { type: "fingerprint"; fingerprint: string }
  | { type: "awaiting-payload" }
  | { type: "complete" }
  | { type: "error"; code: PairingErrorCode | "timeout"; message: string };

export type ChannelHandlers = { onMessage: (event: string, payload: unknown) => void };
export type JoinedChannel = {
  send: (event: string, payload?: Record<string, unknown>) => Promise<boolean>;
  close: () => Promise<void>;
};
/** Joins one private broadcast topic. Resolves once joined; rejects if refused. */
export type PairingTransport = { join: (topic: string, handlers: ChannelHandlers) => Promise<JoinedChannel> };

export type PairingDeps = {
  accountId: string;
  transport: PairingTransport;
  fetchPublished: () => Promise<PublishedIdentityRow[]>;
  save: (identity: StoredIdentity) => Promise<void>;
  onEvent: (event: PairingEvent) => void;
};

export type PairingSession = { confirmFingerprint: () => void; rejectFingerprint: () => void; cancel: () => void };

type Payload = { legacyCdv1Key?: unknown; accountIdentity?: unknown };

function parseKey(value: unknown): Uint8Array | null {
  if (typeof value !== "string") return null;
  try {
    const bytes = base64ToBytes(value);
    return bytes.length === 32 ? bytes : null;
  } catch {
    return null;
  }
}

const isEnvelope = (v: unknown): v is PairingPayloadEnvelope =>
  typeof (v as PairingPayloadEnvelope)?.iv === "string" &&
  typeof (v as PairingPayloadEnvelope)?.ciphertext === "string";

export function startPairing(deps: PairingDeps): PairingSession {
  const me = createPairingEphemeralKeypair();
  let peer: Uint8Array | null = null;
  let confirmed = false;
  let received: Payload | null = null;
  let adopting = false;
  let finished = false;
  let badMessages = 0;
  let channel: JoinedChannel | null = null;
  let closed = false;

  const wipe = () => {
    if (received) received.accountIdentity = received.legacyCdv1Key = undefined;
    received = null;
    me.secretKey.fill(0);
  };

  let stepTimer: NodeJS.Timeout | undefined;
  const hardTimer = setTimeout(
    () => end({ type: "error", code: "timeout", message: PAIRING_MESSAGES.timeout }),
    MAX_SESSION_MS,
  );
  const restartTimer = () => {
    clearTimeout(stepTimer);
    stepTimer = setTimeout(() => {
      if (!adopting) end({ type: "error", code: "timeout", message: PAIRING_MESSAGES.timeout });
    }, STEP_TIMEOUT_MS);
  };

  const send = (event: string, payload?: Record<string, unknown>) =>
    channel ? channel.send(event, payload).catch(() => false) : Promise.resolve(false);

  function end(final: PairingEvent, abort = false) {
    if (finished) return;
    finished = true;
    clearTimeout(stepTimer);
    clearTimeout(hardTimer);
    wipe();
    const ch = channel;
    void (async () => {
      if (abort) await send("abort");
      if (ch && !closed) {
        closed = true;
        await ch.close().catch(() => undefined);
      }
    })();
    deps.onEvent(final);
  }
  const fail = (code: PairingErrorCode, abort = true) =>
    end({ type: "error", code, message: PAIRING_MESSAGES[code] }, abort);

  const badMessage = () => {
    badMessages += 1;
    if (badMessages >= MAX_BAD_MESSAGES) fail("too-many-attempts");
  };

  const adopt = async () => {
    if (adopting || finished || !received) return;
    adopting = true;
    const payload = received;
    try {
      const identity = payload.accountIdentity as ReceivedIdentity | undefined;
      if (!identity) return fail("no-identity");
      const verdict = verifyPairedIdentity(identity, await deps.fetchPublished());
      if (!verdict.ok) return fail(verdict.reason === "malformed" ? "failed" : "not-published");
      await deps.save({
        accountId: deps.accountId,
        deviceId: identity.deviceId,
        keys: identity.keys.map((k) => ({ version: k.version, secretKey: k.secretKey })),
        legacyCdv1Key: typeof payload.legacyCdv1Key === "string" ? payload.legacyCdv1Key : undefined,
      });
      await send("complete");
      end({ type: "complete" });
    } catch {
      fail("failed");
    } finally {
      adopting = false;
    }
  };

  const onHello = (message: unknown) => {
    if (finished || adopting) return;
    const key = parseKey((message as { publicKey?: unknown } | null)?.publicKey);
    if (!key) return badMessage();
    if (!peer) {
      peer = key;
      restartTimer();
      deps.onEvent({ type: "fingerprint", fingerprint: computePairingFingerprint(me.publicKey, key) });
      return;
    }
    if (!sameBytes(peer, key)) fail("peer-conflict");
  };

  const onPayload = (message: unknown) => {
    if (finished || received || adopting) return;
    const { senderPublicKey, envelope } = (message ?? {}) as { senderPublicKey?: unknown; envelope?: unknown };
    const sender = parseKey(senderPublicKey);
    if (!peer || !sender || !sameBytes(sender, peer) || !isEnvelope(envelope)) return badMessage();
    try {
      const key = computePairingKey(me.secretKey, me.publicKey, peer);
      received = decryptPairingPayload<Payload>(envelope, key, me.publicKey, peer);
      key.fill(0);
    } catch {
      return badMessage();
    }
    if (confirmed) void adopt();
  };

  const sessionId = newPairingSessionId();
  restartTimer();
  void (async () => {
    try {
      const joined = await deps.transport.join(pairingTopic(deps.accountId, me.publicKey), {
        onMessage: (event, payload) => {
          if (event === "primary-hello") onHello(payload);
          else if (event === "payload") onPayload(payload);
          else if (event === "abort" && !adopting) fail("rejected", false);
        },
      });
      if (finished) {
        closed = true;
        await joined.close().catch(() => undefined);
        return;
      }
      channel = joined;
      void send("ready"); // a phone that scanned before the join says hello again
      deps.onEvent({
        type: "waiting",
        url: buildPairingUrl(me.publicKey, sessionId),
        manualCode: encodeManualCode(me.publicKey),
      });
    } catch {
      fail("channel", false);
    }
  })();

  return {
    confirmFingerprint: () => {
      if (finished || !peer || confirmed) return;
      confirmed = true;
      restartTimer();
      if (received) void adopt();
      else deps.onEvent({ type: "awaiting-payload" });
    },
    rejectFingerprint: () => {
      if (!finished && !adopting) fail("rejected");
    },
    cancel: () => {
      if (!adopting) fail("rejected");
    },
  };
}
