import { ActionPanel, Icon, List } from "@raycast/api";

import { ForgetDeviceAction, RequirePairing } from "./RequirePairing";

/** A paired command whose view is not built yet. Pairing works; nothing is read or written here. */
export function ComingNext({ what }: { what: string }) {
  return (
    <RequirePairing>
      {(_paired, reload) => (
        <List>
          <List.EmptyView
            icon={Icon.Hammer}
            title="Coming next"
            description={`This Mac is paired. ${what} is the next step; use Log and Activities meanwhile.`}
            actions={
              <ActionPanel>
                <ForgetDeviceAction onForgotten={reload} />
              </ActionPanel>
            }
          />
        </List>
      )}
    </RequirePairing>
  );
}
