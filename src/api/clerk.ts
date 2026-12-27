/**
 * Clerk sign-in for a desktop client, through Clerk's Frontend API in
 * native mode (`_is_native=1`, the client token in the Authorization
 * header): the same kind of session the iPhone app holds, so Supabase
 * accepts its session token (`role: authenticated`). A Clerk OAuth token
 * would not be accepted (cadence-app docs/prd/mcp-server.md, #3127).
 *
 * Email-code sign-in only. The client token is long-lived and goes to the
 * Keychain via the caller; session tokens last about 60 s and are minted
 * fresh for every request batch. Nothing here logs or returns a token in an
 * error message.
 */

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type ClerkSession = {
  /** The Clerk client token (Authorization header). A secret: Keychain only. */
  clientToken: string;
  sessionId: string;
  userId: string;
};

export class ClerkError extends Error {
  constructor(
    message: string,
    readonly code: "network" | "not-found" | "bad-code" | "no-email-code" | "signed-out" | "unexpected",
  ) {
    super(message);
  }
}

/** The Frontend API host is encoded in the publishable key: `pk_<env>_<base64("<host>$")>`. */
export function frontendApiHost(publishableKey: string): string {
  const match = /^pk_(test|live)_([A-Za-z0-9+/=]+)$/.exec(publishableKey.trim());
  if (!match) throw new ClerkError("That is not a Clerk publishable key", "unexpected");
  const host = Buffer.from(match[2], "base64").toString("utf8").replace(/\$$/, "");
  if (!/^[a-z0-9.-]+$/i.test(host)) throw new ClerkError("That is not a Clerk publishable key", "unexpected");
  return host;
}

type Json = Record<string, unknown> & { response?: Record<string, unknown>; errors?: Array<{ code?: string }> };

export class ClerkClient {
  private clientToken: string | null;

  constructor(
    private readonly host: string,
    private readonly fetchImpl: FetchLike = fetch,
    clientToken: string | null = null,
  ) {
    this.clientToken = clientToken;
  }

  /** The latest client token (Clerk may rotate it on any response). */
  get token(): string | null {
    return this.clientToken;
  }

  private async call(method: "GET" | "POST" | "DELETE", path: string, form?: Record<string, string>): Promise<Json> {
    const url = `https://${this.host}/v1${path}${path.includes("?") ? "&" : "?"}_is_native=1`;
    const headers: Record<string, string> = { "content-type": "application/x-www-form-urlencoded" };
    if (this.clientToken) headers.authorization = this.clientToken;
    let res: Response;
    try {
      res = await this.fetchImpl(url, {
        method,
        headers,
        body: form ? new URLSearchParams(form).toString() : undefined,
      });
    } catch {
      throw new ClerkError("Cannot reach Clerk. Check your connection.", "network");
    }
    const rotated = res.headers.get("authorization");
    if (rotated) this.clientToken = rotated;
    const json = ((await res.json().catch(() => ({}))) ?? {}) as Json;
    if (!res.ok) {
      const code = json.errors?.[0]?.code ?? "";
      if (code === "form_identifier_not_found")
        throw new ClerkError("No Cadence account uses that email.", "not-found");
      if (code === "form_code_incorrect" || code === "verification_failed")
        throw new ClerkError("That code is not right. Try again.", "bad-code");
      if (res.status === 401 || res.status === 404) throw new ClerkError("Signed out. Sign in again.", "signed-out");
      throw new ClerkError(`Clerk refused the request (${res.status}).`, "unexpected");
    }
    return json;
  }

  /** Starts an email-code sign-in and sends the code. Returns the sign-in attempt id. */
  async startEmailCode(email: string): Promise<string> {
    await this.call("GET", "/client");
    const created = await this.call("POST", "/client/sign_ins", { identifier: email.trim() });
    const signIn = (created.response ?? created) as {
      id?: string;
      supported_first_factors?: Array<{ strategy?: string; email_address_id?: string }>;
    };
    const factor = signIn.supported_first_factors?.find((f) => f.strategy === "email_code");
    if (!signIn.id || !factor?.email_address_id) {
      throw new ClerkError("This account cannot sign in with an email code.", "no-email-code");
    }
    await this.call("POST", `/client/sign_ins/${encodeURIComponent(signIn.id)}/prepare_first_factor`, {
      strategy: "email_code",
      email_address_id: factor.email_address_id,
    });
    return signIn.id;
  }

  async verifyEmailCode(signInId: string, code: string): Promise<ClerkSession> {
    const done = await this.call("POST", `/client/sign_ins/${encodeURIComponent(signInId)}/attempt_first_factor`, {
      strategy: "email_code",
      code: code.replace(/\s/g, ""),
    });
    const signIn = (done.response ?? done) as { status?: string; created_session_id?: string };
    const client = (done.client ?? {}) as { sessions?: Array<{ id?: string; user?: { id?: string } }> };
    const sessionId = signIn.created_session_id;
    const userId = client.sessions?.find((s) => s.id === sessionId)?.user?.id;
    if (signIn.status !== "complete" || !sessionId || !this.clientToken) {
      throw new ClerkError(
        "Sign-in needs another step this extension does not support (for example two-factor).",
        "unexpected",
      );
    }
    return { clientToken: this.clientToken, sessionId, userId: userId ?? (await this.userIdFromToken(sessionId)) };
  }

  private async userIdFromToken(sessionId: string): Promise<string> {
    const jwt = await this.sessionToken(sessionId);
    return subjectOf(jwt);
  }

  /** A fresh Clerk session JWT (about 60 s) for Supabase. */
  async sessionToken(sessionId: string): Promise<string> {
    const json = await this.call("POST", `/client/sessions/${encodeURIComponent(sessionId)}/tokens`, {});
    if (typeof json.jwt !== "string") throw new ClerkError("Signed out. Sign in again.", "signed-out");
    return json.jwt;
  }

  /** Ends the session on Clerk's side. Best effort: forgetting the device must not depend on it. */
  async signOut(sessionId: string): Promise<void> {
    await this.call("POST", `/client/sessions/${encodeURIComponent(sessionId)}/remove`).catch(() => undefined);
  }
}

/** The `sub` claim of a JWT, without verifying it (the server verifies). */
export function subjectOf(jwt: string): string {
  try {
    const claims = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8")) as { sub?: unknown };
    if (typeof claims.sub === "string") return claims.sub;
  } catch {
    // fall through
  }
  throw new ClerkError("Clerk returned an unreadable session.", "unexpected");
}
