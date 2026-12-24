/**
 * Supabase `/graphql/v1` (pg_graphql) with the account's Clerk session token.
 * Reads only. Errors carry the operation name and status, never the body.
 */
import type { FetchLike } from "./clerk";

export type GraphqlConfig = {
  supabaseUrl: string;
  /** The project's publishable (anon) key: not a secret, but private config, never in the repo. */
  supabaseKey: string;
  fetchImpl?: FetchLike;
  /** A fresh Clerk session JWT per request. */
  token: () => Promise<string>;
};

export class GraphqlError extends Error {
  constructor(
    readonly operation: string,
    readonly status: number,
  ) {
    super(status === 401 ? "Signed out. Sign in again." : `Cadence could not load data (${operation}, ${status}).`);
  }
}

export async function gql<T>(config: GraphqlConfig, operation: string, query: string, variables: object): Promise<T> {
  const fetchImpl = config.fetchImpl ?? fetch;
  const url = `${config.supabaseUrl.replace(/\/+$/, "")}/graphql/v1`;
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        apikey: config.supabaseKey,
        authorization: `Bearer ${await config.token()}`,
      },
      body: JSON.stringify({ query, variables, operationName: operation }),
    });
  } catch {
    throw new GraphqlError(operation, 0);
  }
  if (!res.ok) throw new GraphqlError(operation, res.status);
  const json = (await res.json().catch(() => null)) as { data?: T; errors?: unknown[] } | null;
  if (!json?.data || (json.errors && json.errors.length > 0)) throw new GraphqlError(operation, res.status);
  return json.data;
}

type Connection<N> = { pageInfo: { hasNextPage: boolean; endCursor: string | null }; edges: Array<{ node: N }> };

/** Follows `endCursor` until the last page, at most `maxPages` (free-plan budget). */
export async function gqlAll<N>(
  config: GraphqlConfig,
  operation: string,
  query: string,
  variables: object,
  pick: (data: unknown) => Connection<N> | null | undefined,
  maxPages = 20,
): Promise<N[]> {
  const out: N[] = [];
  let after: string | null = null;
  for (let page = 0; page < maxPages; page++) {
    const data: unknown = await gql<unknown>(config, operation, query, { ...variables, after });
    const conn = pick(data);
    if (!conn) throw new GraphqlError(operation, 200);
    out.push(...conn.edges.map((e) => e.node));
    if (!conn.pageInfo.hasNextPage || !conn.pageInfo.endCursor) return out;
    after = conn.pageInfo.endCursor;
  }
  return out;
}
