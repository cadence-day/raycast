/**
 * macOS Keychain through the `security` CLI, the only place key material
 * and the Clerk client token live. Commands go through `security -i` on
 * stdin, so a secret never appears in a process's argv (visible to `ps`).
 * Values are base64 or token strings, and names are checked, so nothing
 * can break out of the quoted argument.
 */
import { spawn } from "node:child_process";

export const SERVICE = "day.cadence.raycast";
const SAFE_NAME = /^[A-Za-z0-9._-]{1,128}$/;
const SAFE_VALUE = /^[A-Za-z0-9+/=._-]{1,65536}$/;

export type SecurityRunner = (stdin: string) => Promise<{ code: number; stdout: string }>;

export const runSecurity: SecurityRunner = (stdin) =>
  new Promise((resolve, reject) => {
    const child = spawn("/usr/bin/security", ["-i"], { stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    child.stdout.on("data", (d: Buffer) => (stdout += d.toString("utf8")));
    child.stderr.resume(); // never surfaced: it can name the item
    child.on("error", () => reject(new Error("The macOS Keychain is not available")));
    child.on("close", (code) => resolve({ code: code ?? 1, stdout }));
    child.stdin.end(stdin + "\n");
  });

function check(name: string): string {
  if (!SAFE_NAME.test(name)) throw new Error("Invalid Keychain item name");
  return name;
}

export class Keychain {
  constructor(private readonly run: SecurityRunner = runSecurity) {}

  async set(account: string, value: string): Promise<void> {
    if (!SAFE_VALUE.test(value)) throw new Error("Refusing to store a value with unexpected characters");
    const { code } = await this.run(`add-generic-password -U -s "${SERVICE}" -a "${check(account)}" -w "${value}"`);
    if (code !== 0) throw new Error("Could not write to the macOS Keychain");
  }

  /** The stored value, or null when there is none. */
  async get(account: string): Promise<string | null> {
    const { stdout } = await this.run(`find-generic-password -s "${SERVICE}" -a "${check(account)}" -w`);
    const value = stdout.trim();
    return SAFE_VALUE.test(value) ? value : null;
  }

  async delete(account: string): Promise<void> {
    await this.run(`delete-generic-password -s "${SERVICE}" -a "${check(account)}"`);
  }
}
