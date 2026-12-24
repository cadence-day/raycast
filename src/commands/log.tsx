import { Action, ActionPanel, Keyboard, Color, Icon, List } from "@raycast/api";
import { useEffect, useState } from "react";

import { addDays, createReader, loadLog, startOfLocalDay, type LogEntry } from "../api/cadence";
import { ForgetDeviceAction, RequirePairing, SignInAgainAction } from "../components/RequirePairing";
import type { Paired } from "../lib/context";
import { LOCKED_NAME, formatDuration, formatTime, minutesBetween } from "../lib/format";

export default function Log() {
  return <RequirePairing>{(paired, reload) => <LogList paired={paired} reload={reload} />}</RequirePairing>;
}

function LogList({ paired, reload }: { paired: Paired; reload: () => void }) {
  const [day, setDay] = useState(() => startOfLocalDay(new Date()));
  const [entries, setEntries] = useState<LogEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let live = true;
    setEntries(null);
    setError(null);
    loadLog(paired.config, day, addDays(day, 1), createReader(paired.config, paired.identity)).then(
      (rows) => live && setEntries(rows),
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
  }, [day, refresh]);

  const isToday = day.getTime() === startOfLocalDay(new Date()).getTime();
  const nav = (
    <>
      <Action
        title="Previous Day"
        icon={Icon.ArrowLeft}
        shortcut={{ modifiers: ["cmd"], key: "[" }}
        onAction={() => setDay(addDays(day, -1))}
      />
      {!isToday && (
        // No future in Cadence: today is the forward edge.
        <Action
          title="Next Day"
          icon={Icon.ArrowRight}
          shortcut={{ modifiers: ["cmd"], key: "]" }}
          onAction={() => setDay(addDays(day, 1))}
        />
      )}
      <Action
        title="Reload"
        icon={Icon.ArrowClockwise}
        shortcut={Keyboard.Shortcut.Common.Refresh}
        onAction={() => setRefresh((n) => n + 1)}
      />
      {error ? <SignInAgainAction onDone={reload} /> : null}
      <ForgetDeviceAction onForgotten={reload} />
    </>
  );

  const title = isToday
    ? "Today"
    : day.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
  const now = new Date();
  const total = (entries ?? []).reduce((sum, e) => sum + minutesBetween(e.start, e.end ?? now), 0);

  return (
    <List
      isLoading={entries === null && !error}
      navigationTitle={`Log · ${title}`}
      searchBarPlaceholder="Filter by activity"
    >
      {error ? (
        <List.EmptyView
          icon={Icon.Warning}
          title="Could not load your log"
          description={error}
          actions={<ActionPanel>{nav}</ActionPanel>}
        />
      ) : entries && entries.length === 0 ? (
        <List.EmptyView
          icon={Icon.Clock}
          title="Nothing recorded yet"
          description={title}
          actions={<ActionPanel>{nav}</ActionPanel>}
        />
      ) : (
        <List.Section title={title} subtitle={entries ? formatDuration(total) : undefined}>
          {(entries ?? []).map((e) => (
            <List.Item
              key={e.id}
              icon={{ source: Icon.CircleFilled, tintColor: e.activity?.color ?? Color.SecondaryText }}
              title={e.activity ? (e.activity.name ?? LOCKED_NAME) : "No activity"}
              subtitle={`${formatTime(e.start)} – ${e.end ? formatTime(e.end) : "now"}`}
              accessories={[{ text: formatDuration(minutesBetween(e.start, e.end ?? now)) }]}
              actions={<ActionPanel>{nav}</ActionPanel>}
            />
          ))}
        </List.Section>
      )}
    </List>
  );
}
