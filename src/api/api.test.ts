import { x25519 } from "@noble/curves/ed25519.js";
import { describe, expect, it, vi } from "vitest";

import { bytesToBase64 } from "../crypto/bytes";
import { encryptCdv2 } from "../crypto/envelope";
import { createReader, loadActivities, loadLog, type StoredIdentity } from "./cadence";
import { ClerkClient, ClerkError, frontendApiHost, subjectOf } from "./clerk";
import { gql, GraphqlError, type GraphqlConfig } from "./graphql";

// Synthetic values only: a made-up host, user and keys.
const fakeJwt = (sub: string) => `h.${Buffer.from(JSON.stringify({ sub })).toString("base64url")}.s`;
const json = (body: unknown, init: { status?: number; headers?: Record<string, string> } = {}) =>
  new Response(JSON.stringify(body), { status: init.status ?? 200, headers: init.headers });

describe("clerk", () => {
  it("reads the Frontend API host from a publishable key", () => {
    const pk = `pk_test_${Buffer.from("example.clerk.test$").toString("base64")}`;
    expect(frontendApiHost(pk)).toBe("example.clerk.test");
    expect(() => frontendApiHost("sk_test_nope")).toThrow(ClerkError);
  });

  it("signs in with an email code in native mode and keeps the rotated client token", async () => {
    const calls: Array<{ url: string; auth?: string; body?: string }> = [];
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url, auth: headers.authorization, body: init?.body as string | undefined });
      if (url.includes("/v1/client?")) return json({ response: {} }, { headers: { authorization: "client-1" } });
      if (url.endsWith("/v1/client/sign_ins?_is_native=1"))
        return json({
          response: { id: "sia_1", supported_first_factors: [{ strategy: "email_code", email_address_id: "idn_1" }] },
        });
      if (url.includes("prepare_first_factor")) return json({ response: { id: "sia_1" } });
      if (url.includes("attempt_first_factor"))
        return json(
          {
            response: { status: "complete", created_session_id: "sess_1" },
            client: { sessions: [{ id: "sess_1", user: { id: "user_x" } }] },
          },
          { headers: { authorization: "client-2" } },
        );
      if (url.includes("/tokens")) return json({ jwt: fakeJwt("user_x") });
      return json({}, { status: 500 });
    });
    const clerk = new ClerkClient("example.clerk.test", fetchImpl);
    const id = await clerk.startEmailCode(" someone+clerk_test@example.com ");
    const session = await clerk.verifyEmailCode(id, "424 242");
    expect(session).toEqual({ clientToken: "client-2", sessionId: "sess_1", userId: "user_x" });
    expect(calls.every((c) => c.url.includes("_is_native=1"))).toBe(true);
    expect(calls[1].auth).toBe("client-1");
    expect(calls.find((c) => c.url.includes("attempt"))?.body).toContain("code=424242");
    expect(subjectOf(await clerk.sessionToken("sess_1"))).toBe("user_x");
  });

  it("maps a wrong code and an unknown email to readable errors without echoing input", async () => {
    const clerk = new ClerkClient("example.clerk.test", async (url) =>
      url.includes("attempt")
        ? json({ errors: [{ code: "form_code_incorrect" }] }, { status: 422 })
        : json({ errors: [{ code: "form_identifier_not_found" }] }, { status: 422 }),
    );
    await expect(clerk.startEmailCode("nobody@example.com")).rejects.toMatchObject({ code: "not-found" });
    await expect(clerk.verifyEmailCode("sia_1", "000000")).rejects.toMatchObject({ code: "bad-code" });
  });
});

describe("graphql", () => {
  const config = (fetchImpl: GraphqlConfig["fetchImpl"]): GraphqlConfig => ({
    supabaseUrl: "http://127.0.0.1:1/",
    supabaseKey: "anon-synthetic",
    token: async () => "jwt-synthetic",
    fetchImpl,
  });

  it("sends the apikey and a bearer token, and never puts the body in an error", async () => {
    let seen: Record<string, string> = {};
    await gql(
      config(async (_u, init) => ((seen = init?.headers as Record<string, string>), json({ data: { ok: 1 } }))),
      "Op",
      "q",
      {},
    );
    expect(seen.apikey).toBe("anon-synthetic");
    expect(seen.authorization).toBe("Bearer jwt-synthetic");
    const err = await gql(
      config(async () => json({ errors: [{ message: "secret detail" }] })),
      "Op",
      "q",
      {},
    ).catch((e: GraphqlError) => e);
    expect(err).toBeInstanceOf(GraphqlError);
    expect(String((err as GraphqlError).message)).not.toContain("secret detail");
  });
});

describe("cadence reads", () => {
  const secret = new Uint8Array(32).fill(21);
  const pub = x25519.getPublicKey(secret);
  const identity: StoredIdentity = {
    accountId: "user_synthetic",
    deviceId: "dev-1",
    keys: [{ version: 1, secretKey: bytesToBase64(secret) }],
  };
  const seal = (text: string) =>
    encryptCdv2(text, { uid: "user_synthetic", did: "dev-1", secretKey: secret }, [
      { uid: "user_synthetic", did: "dev-1", publicKey: pub },
    ]);
  const page = (field: string, nodes: unknown[]) => ({
    data: { [field]: { pageInfo: { hasNextPage: false, endCursor: null }, edges: nodes.map((node) => ({ node })) } },
  });

  const server = (): GraphqlConfig => ({
    supabaseUrl: "http://127.0.0.1:1",
    supabaseKey: "anon",
    token: async () => "jwt",
    fetchImpl: async (_url, init) => {
      const { operationName } = JSON.parse(String(init?.body));
      if (operationName === "RaycastPublishedKeys")
        return json(page("user_public_keysCollection", [{ device_id: "dev-1", public_key: bytesToBase64(pub) }]));
      if (operationName === "RaycastTimeslices")
        return json(
          page("timeslicesCollection", [
            { id: "t1", start_time: "2026-12-24T08:00:00Z", end_time: "2026-12-24T09:00:00Z", activity_id: "a1" },
            { id: "t2", start_time: "2026-12-24T09:00:00Z", end_time: null, activity_id: "a2" },
          ]),
        );
      return json(
        page("activitiesCollection", [
          { id: "a1", name: seal("Deep work"), color: "#FF0000", icon_key: null, position: 2 },
          { id: "a2", name: "enc:legacy", color: "not-a-color", icon_key: null, position: 1 },
          { id: "a3", name: "Plain name", color: "#00ff00", icon_key: null, position: 0 },
        ]),
      );
    },
  });

  it("decrypts names locally and marks unreadable ones as null, never raw", async () => {
    const cfg = server();
    const read = createReader(cfg, identity);
    const log = await loadLog(cfg, new Date("2026-12-24T00:00:00Z"), new Date("2026-12-25T00:00:00Z"), read);
    expect(log.map((e) => e.activity?.name)).toEqual(["Deep work", null]);
    expect(log[1].activity?.color).toBe("#8E8E93");
    expect(log[1].end).toBeNull();
    const acts = await loadActivities(cfg, "user_synthetic", read);
    expect(acts.map((a) => a.name)).toEqual(["Plain name", null, "Deep work"]);
  });

  it("returns null for an envelope sealed to someone else", async () => {
    const other = new Uint8Array(32).fill(22);
    const foreign = encryptCdv2("Not yours", { uid: "user_synthetic", did: "dev-1", secretKey: other }, [
      { uid: "user_synthetic", did: "dev-1", publicKey: x25519.getPublicKey(other) },
    ]);
    await expect(createReader(server(), identity)(foreign)).resolves.toBeNull();
  });
});
