/**
 * The reads the commands make, shaped from cadence-app's own `.graphql`
 * documents (activities, timeslices, social). Every decrypt is local.
 */
import { x25519 } from "@noble/curves/ed25519.js";

import { base64ToBytes } from "../crypto/bytes";
import { decryptCdv2, isCdv2, type Cdv2Identity, type SenderKeyResolver } from "../crypto/envelope";
import type { PublishedIdentityRow } from "../crypto/identityCheck";
import { gqlAll, type GraphqlConfig } from "./graphql";

export const PUBLISHED_KEYS = `query RaycastPublishedKeys($userId: String!, $after: Cursor) {
  user_public_keysCollection(first: 100, after: $after, filter: { user_id: { eq: $userId }, revoked_at: { is: NULL } }) {
    pageInfo { hasNextPage endCursor }
    edges { node { device_id public_key } }
  }
}`;

export const TIMESLICES_FROM_TO = `query RaycastTimeslices($startUtc: Datetime!, $endUtc: Datetime!, $after: Cursor) {
  timeslicesCollection(
    first: 100
    after: $after
    filter: { deleted_at: { is: NULL }, start_time: { lt: $endUtc }, or: [{ end_time: { is: NULL } }, { end_time: { gt: $startUtc } }] }
    orderBy: [{ start_time: AscNullsLast }, { id: AscNullsLast }]
  ) {
    pageInfo { hasNextPage endCursor }
    edges { node { id start_time end_time activity_id } }
  }
}`;

export const ACTIVITIES_BY_IDS = `query RaycastActivitiesByIds($ids: [UUID!]!, $after: Cursor) {
  activitiesCollection(first: 100, after: $after, filter: { deleted_at: { is: NULL }, id: { in: $ids } }) {
    pageInfo { hasNextPage endCursor }
    edges { node { id name color icon_key status position } }
  }
}`;

export const ENABLED_ACTIVITIES = `query RaycastEnabledActivities($userId: String!, $after: Cursor) {
  activitiesCollection(first: 100, after: $after, filter: { deleted_at: { is: NULL }, user_id: { eq: $userId }, status: { eq: "ENABLED" } }) {
    pageInfo { hasNextPage endCursor }
    edges { node { id name color icon_key status position } }
  }
}`;

type Conn<N> = { pageInfo: { hasNextPage: boolean; endCursor: string | null }; edges: Array<{ node: N }> };
type KeyNode = { device_id: string | null; public_key: string | null };
type SliceNode = { id: string; start_time: string; end_time: string | null; activity_id: string | null };
type ActivityNode = {
  id: string;
  name: string | null;
  color: string | null;
  icon_key: string | null;
  position: number | null;
};

const conn =
  <N>(field: string) =>
  (data: unknown) =>
    (data as Record<string, Conn<N> | undefined>)?.[field];

/** The identity a paired Mac holds: the account's, cloned from the phone. */
export type StoredIdentity = {
  accountId: string;
  deviceId: string;
  keys: Array<{ version: number; secretKey: string }>;
  legacyCdv1Key?: string;
};

export async function fetchPublishedKeys(config: GraphqlConfig, userId: string): Promise<PublishedIdentityRow[]> {
  const nodes = await gqlAll<KeyNode>(
    config,
    "RaycastPublishedKeys",
    PUBLISHED_KEYS,
    { userId },
    conn("user_public_keysCollection"),
  );
  return nodes
    .filter((n): n is { device_id: string; public_key: string } => Boolean(n.device_id && n.public_key))
    .map((n) => ({ deviceId: n.device_id, publicKey: n.public_key }));
}

/** Text a value can show: plaintext as is, a cdv2 envelope opened locally, `null` when this Mac cannot read it. */
export type Reader = (value: string | null | undefined) => Promise<string | null>;

export function createReader(config: GraphqlConfig, identity: StoredIdentity): Reader {
  const selves: Cdv2Identity[] = [...identity.keys]
    .sort((a, b) => b.version - a.version)
    .map((k) => ({ uid: identity.accountId, did: identity.deviceId, secretKey: base64ToBytes(k.secretKey) }));
  const ownPublic = selves.map((s) => x25519.getPublicKey(s.secretKey));
  const published = new Map<string, Promise<PublishedIdentityRow[]>>();
  const rowsFor = (uid: string) => {
    if (!published.has(uid))
      published.set(
        uid,
        fetchPublishedKeys(config, uid).catch(() => []),
      );
    return published.get(uid)!;
  };
  const resolve: SenderKeyResolver = async (sender) => {
    const local =
      sender.uid === identity.accountId && (!sender.did || sender.did === identity.deviceId) ? ownPublic : [];
    const rows = (await rowsFor(sender.uid)).filter((r) => !sender.did || r.deviceId === sender.did);
    return [...local, ...rows.map((r) => base64ToBytes(r.publicKey))];
  };
  return async (value) => {
    if (value == null || value === "") return null;
    if (isCdv2(value)) return decryptCdv2(value, selves, resolve).catch(() => null);
    // Legacy `enc:` / `cdv1:` rows stay unreadable here for now (never shown raw).
    if (/^(enc|cdv1):/.test(value)) return null;
    return value;
  };
}

export type Activity = { id: string; name: string | null; color: string; position: number };

const FALLBACK_COLOR = "#8E8E93";
const safeColor = (c: string | null) => (c && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(c) ? c : FALLBACK_COLOR);

async function readActivities(nodes: ActivityNode[], read: Reader): Promise<Activity[]> {
  return Promise.all(
    nodes.map(async (n) => ({
      id: n.id,
      name: await read(n.name),
      color: safeColor(n.color),
      position: n.position ?? 0,
    })),
  );
}

export async function loadActivities(config: GraphqlConfig, userId: string, read: Reader): Promise<Activity[]> {
  const nodes = await gqlAll<ActivityNode>(
    config,
    "RaycastEnabledActivities",
    ENABLED_ACTIVITIES,
    { userId },
    conn("activitiesCollection"),
  );
  return (await readActivities(nodes, read)).sort((a, b) => a.position - b.position);
}

export type LogEntry = { id: string; start: Date; end: Date | null; activity: Activity | null };

/** Every timeslice overlapping [from, to), with its activity (name decrypted locally). */
export async function loadLog(config: GraphqlConfig, from: Date, to: Date, read: Reader): Promise<LogEntry[]> {
  const slices = await gqlAll<SliceNode>(
    config,
    "RaycastTimeslices",
    TIMESLICES_FROM_TO,
    { startUtc: from.toISOString(), endUtc: to.toISOString() },
    conn("timeslicesCollection"),
  );
  const ids = [...new Set(slices.map((s) => s.activity_id).filter((id): id is string => Boolean(id)))];
  const activities =
    ids.length === 0
      ? []
      : await readActivities(
          await gqlAll<ActivityNode>(
            config,
            "RaycastActivitiesByIds",
            ACTIVITIES_BY_IDS,
            { ids },
            conn("activitiesCollection"),
          ),
          read,
        );
  const byId = new Map(activities.map((a) => [a.id, a]));
  return slices.map((s) => ({
    id: s.id,
    start: new Date(s.start_time),
    end: s.end_time ? new Date(s.end_time) : null,
    activity: s.activity_id ? (byId.get(s.activity_id) ?? null) : null,
  }));
}

export function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}
