import { Action, ActionPanel, Detail, Icon } from "@raycast/api";

import { ForgetDeviceAction, RequirePairing } from "../components/RequirePairing";
import { forgetThisDevice } from "../lib/context";

export default function Pair() {
  return (
    <RequirePairing>
      {(paired, reload) => (
        <Detail
          markdown={
            "## This Mac is paired\n\n" +
            "Log, Activities and the other Cadence commands read your data with the key in this Mac's Keychain.\n\n" +
            "Pair again to replace the key (for example after a key change on your phone). " +
            "Forget this device to remove it from this Mac."
          }
          metadata={
            <Detail.Metadata>
              <Detail.Metadata.Label title="Key versions" text={String(paired.identity.keys.length)} />
              <Detail.Metadata.Label title="Stored in" text="macOS Keychain" />
            </Detail.Metadata>
          }
          actions={
            <ActionPanel>
              <Action
                title="Pair Again"
                icon={Icon.RotateClockwise}
                onAction={async () => {
                  await forgetThisDevice();
                  reload();
                }}
              />
              <ForgetDeviceAction onForgotten={reload} />
            </ActionPanel>
          }
        />
      )}
    </RequirePairing>
  );
}
