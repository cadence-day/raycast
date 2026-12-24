/**
 * An in-memory stand-in for the Realtime pairing channel and the phone, for
 * tests and offline development. It enforces the same topic rule as the
 * server's RLS (`pairing:<caller>:...` only) and plays the app's primary
 * device (`deviceLinking.ts#startAsPrimaryDevice`) with synthetic keys.
 */
import { bytesToBase64 } from "../crypto/bytes";
import {
  computePairingFingerprint,
  computePairingKey,
  createPairingEphemeralKeypair,
  encryptPairingPayload,
} from "../crypto/pairing";
import type { ChannelHandlers, JoinedChannel, PairingTransport } from "./session";

type Member = { id: number; handlers: ChannelHandlers };

export class MockPairingServer {
  private topics = new Map<string, Member[]>();
  private nextId = 1;
  /** Every frame relayed, so a test can assert what crossed the wire. */
  readonly frames: Array<{ topic: string; event: string; payload: unknown }> = [];

  /** A transport authenticated as `userId`, like a client holding that account's Clerk token. */
  transportFor(userId: string): PairingTransport {
    return {
      join: async (topic, handlers) => {
        if (!topic.startsWith(`pairing:${userId}:`)) throw new Error("Unauthorized");
        const member = { id: this.nextId++, handlers };
        this.topics.set(topic, [...(this.topics.get(topic) ?? []), member]);
        const channel: JoinedChannel = {
          send: async (event, payload = {}) => {
            this.frames.push({ topic, event, payload });
            for (const other of this.topics.get(topic) ?? []) {
              if (other.id !== member.id) queueMicrotask(() => other.handlers.onMessage(event, payload));
            }
            return true;
          },
          close: async () => {
            this.topics.set(
              topic,
              (this.topics.get(topic) ?? []).filter((m) => m.id !== member.id),
            );
          },
        };
        return channel;
      },
    };
  }
}

/** The phone, as the primary device. `payload` is what it would send after "Confirm & link". */
export async function joinAsPhone(
  transport: PairingTransport,
  topic: string,
  newDevicePublicKey: Uint8Array,
  payload: Record<string, unknown>,
) {
  const me = createPairingEphemeralKeypair();
  let completed = false;
  let aborted = false;
  const hello = () => channel.send("primary-hello", { publicKey: bytesToBase64(me.publicKey) });
  const channel = await transport.join(topic, {
    onMessage: (event) => {
      if (event === "ready") void hello();
      if (event === "complete") completed = true;
      if (event === "abort") aborted = true;
    },
  });
  await hello();
  return {
    publicKey: me.publicKey,
    fingerprint: computePairingFingerprint(me.publicKey, newDevicePublicKey),
    hello,
    confirmAndSend: async () => {
      const key = computePairingKey(me.secretKey, me.publicKey, newDevicePublicKey);
      const envelope = encryptPairingPayload(payload, key, me.publicKey, newDevicePublicKey);
      await channel.send("payload", { senderPublicKey: bytesToBase64(me.publicKey), envelope });
    },
    sendRaw: (event: string, body: Record<string, unknown>) => channel.send(event, body),
    get completed() {
      return completed;
    },
    get aborted() {
      return aborted;
    },
  };
}
