import { describe, expect, it } from "vitest";

import { Keychain, type SecurityRunner } from "./keychain";
import { Store } from "./store";

/** A fake `security -i` that keeps items in memory and records every command it receives on stdin. */
function fakeSecurity() {
  const items = new Map<string, string>();
  const commands: string[] = [];
  const run: SecurityRunner = async (stdin) => {
    commands.push(stdin);
    const account = /-a "([^"]+)"/.exec(stdin)?.[1] ?? "";
    if (stdin.startsWith("add-generic-password")) {
      items.set(account, /-w "([^"]+)"/.exec(stdin)![1]);
      return { code: 0, stdout: "" };
    }
    if (stdin.startsWith("find-generic-password")) {
      return items.has(account) ? { code: 0, stdout: items.get(account)! + "\n" } : { code: 44, stdout: "" };
    }
    items.delete(account);
    return { code: 0, stdout: "" };
  };
  return { run, items, commands };
}

// Synthetic values only.
const session = { clientToken: "client.synthetic.token", sessionId: "sess_synthetic", userId: "user_synthetic" };
const identity = {
  accountId: "user_synthetic",
  deviceId: "dev-1",
  keys: [{ version: 1, secretKey: Buffer.alloc(32, 5).toString("base64") }],
};

describe("Keychain store", () => {
  it("round-trips the session and identity, all under the extension's service", async () => {
    const fake = fakeSecurity();
    const store = new Store(new Keychain(fake.run));
    expect(await store.session()).toBeNull();
    await store.saveSession(session);
    await store.saveIdentity(identity);
    expect(await store.session()).toEqual(session);
    expect(await store.identity()).toEqual(identity);
    expect(fake.commands.every((c) => c.includes('-s "day.cadence.raycast"'))).toBe(true);
  });

  it("forgetting the session keeps the key; forgetting the device removes both", async () => {
    const fake = fakeSecurity();
    const store = new Store(new Keychain(fake.run));
    await store.saveSession(session);
    await store.saveIdentity(identity);
    await store.forgetSession();
    expect(await store.session()).toBeNull();
    expect(await store.identity()).toEqual(identity);
    await store.forget();
    expect(fake.items.size).toBe(0);
  });

  it("refuses names and values that could break out of the quoted command", async () => {
    const keychain = new Keychain(fakeSecurity().run);
    await expect(keychain.set('x" -w "y', "abc")).rejects.toThrow();
    await expect(keychain.set("ok", 'abc"; delete-keychain')).rejects.toThrow();
  });

  it("ignores a malformed identity item instead of using it", async () => {
    const fake = fakeSecurity();
    fake.items.set(
      "identity",
      Buffer.from(JSON.stringify({ accountId: "u", deviceId: "d", keys: [] })).toString("base64"),
    );
    expect(await new Store(new Keychain(fake.run)).identity()).toBeNull();
  });
});
