/**
 * The real pairing channel: a private Supabase Realtime broadcast topic,
 * joined with the account's Clerk session token (cadence-app
 * `pairingChannel.ts`). The token callback is re-read on every heartbeat, so
 * the ~60 s Clerk tokens do not close the channel mid-pairing (#2585).
 * There is no public fallback.
 */
import { createClient } from "@supabase/supabase-js";

import type { PairingTransport } from "./session";

const JOIN_TIMEOUT_MS = 15_000;
const EVENTS = ["primary-hello", "payload", "abort", "ready", "complete"] as const;

export function realtimeTransport(
  supabaseUrl: string,
  supabaseKey: string,
  token: () => Promise<string>,
): PairingTransport {
  return {
    join: async (topic, handlers) => {
      const client = createClient(supabaseUrl, supabaseKey, {
        accessToken: token,
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const close = async () => {
        await client.removeAllChannels().catch(() => undefined);
        client.realtime.disconnect();
      };
      try {
        await client.realtime.setAuth();
        // `ack`: a send resolves "ok" only once the server accepted it (#2585).
        const channel = client.channel(topic, { config: { private: true, broadcast: { self: false, ack: true } } });
        for (const event of EVENTS) {
          channel.on("broadcast", { event }, ({ payload }) => handlers.onMessage(event, payload));
        }
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error("join timed out")), JOIN_TIMEOUT_MS);
          channel.subscribe((status) => {
            if (status === "SUBSCRIBED") {
              clearTimeout(timer);
              resolve();
            } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
              clearTimeout(timer);
              reject(new Error(`join ${status}`));
            }
          });
        });
        return {
          send: async (event, payload = {}) => {
            await client.realtime.setAuth().catch(() => undefined);
            return (await channel.send({ type: "broadcast", event, payload })) === "ok";
          },
          close,
        };
      } catch (error) {
        await close();
        throw error;
      }
    },
  };
}
