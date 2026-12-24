import { Action, ActionPanel, Keyboard, Icon, List } from "@raycast/api";
import { useEffect, useState } from "react";

import { createReader, loadActivities, type Activity } from "../api/cadence";
import { ForgetDeviceAction, RequirePairing, SignInAgainAction } from "../components/RequirePairing";
import type { Paired } from "../lib/context";
import { LOCKED_NAME } from "../lib/format";

export default function Activities() {
  return <RequirePairing>{(paired, reload) => <ActivityList paired={paired} reload={reload} />}</RequirePairing>;
}

function ActivityList({ paired, reload }: { paired: Paired; reload: () => void }) {
  const [activities, setActivities] = useState<Activity[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    let live = true;
    setError(null);
    loadActivities(paired.config, paired.session.userId, createReader(paired.config, paired.identity)).then(
      (rows) => live && setActivities(rows),
      (e: Error) => live && setError(e.message),
    );
    return () => {
      live = false;
    };
  }, [refresh]);

  const actions = (
    <ActionPanel>
      <Action
        title="Reload"
        icon={Icon.ArrowClockwise}
        shortcut={Keyboard.Shortcut.Common.Refresh}
        onAction={() => setRefresh((n) => n + 1)}
      />
      {error ? <SignInAgainAction onDone={reload} /> : null}
      <ForgetDeviceAction onForgotten={reload} />
    </ActionPanel>
  );

  return (
    <List isLoading={activities === null && !error} searchBarPlaceholder="Search activities">
      {error ? (
        <List.EmptyView
          icon={Icon.Warning}
          title="Could not load your activities"
          description={error}
          actions={actions}
        />
      ) : activities && activities.length === 0 ? (
        <List.EmptyView
          icon={Icon.List}
          title="No activities yet"
          description="Add activities in the Cadence app."
          actions={actions}
        />
      ) : (
        (activities ?? []).map((a) => (
          <List.Item
            key={a.id}
            icon={{ source: Icon.CircleFilled, tintColor: a.color }}
            title={a.name ?? LOCKED_NAME}
            actions={actions}
          />
        ))
      )}
    </List>
  );
}
