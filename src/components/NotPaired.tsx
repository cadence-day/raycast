import { Action, ActionPanel, Icon, List } from "@raycast/api";
import { type CommandId, notPairedState } from "../lib/empty-state";

/** Placeholder view for every command until pairing lands. No network, no Keychain. */
export function NotPaired({ command }: { command: CommandId }) {
  const s = notPairedState(command);
  return (
    <List>
      <List.EmptyView
        icon={Icon.Link}
        title={s.title}
        description={s.description}
        actions={
          <ActionPanel>
            {/* TODO(#2596): start pairing. Intentionally does nothing yet. */}
            <Action title={s.actionTitle} icon={Icon.Link} onAction={() => undefined} />
          </ActionPanel>
        }
      />
    </List>
  );
}
