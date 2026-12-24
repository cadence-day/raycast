import { Action, Alert, confirmAlert, Detail, Icon, showToast, Toast } from "@raycast/api";
import { useCallback, useEffect, useState, type ReactNode } from "react";

import { forgetThisDevice, loadPairingState, store, type Paired, type PairingState } from "../lib/context";
import { PairFlow } from "./PairFlow";

/** Shows the pairing flow until this Mac holds the account key, then renders the command. */
export function RequirePairing({ children }: { children: (paired: Paired, reload: () => void) => ReactNode }) {
  const [state, setState] = useState<PairingState | { kind: "loading" } | { kind: "error"; message: string }>({
    kind: "loading",
  });
  const reload = useCallback(() => {
    loadPairingState().then(setState, () =>
      setState({ kind: "error", message: "Check the extension preferences: the Clerk publishable key looks wrong." }),
    );
  }, []);
  useEffect(reload, [reload]);

  if (state.kind === "loading") return <Detail isLoading markdown="" />;
  if (state.kind === "error") return <Detail markdown={`## Cannot start\n\n${state.message}`} />;
  if (state.kind === "paired") return <>{children(state, reload)}</>;
  return (
    <PairFlow settings={state.settings} session={state.kind === "signed-in" ? state.session : null} onPaired={reload} />
  );
}

/** Shown when Clerk refuses the stored session (expired or signed out elsewhere). Keeps the key. */
export function SignInAgainAction({ onDone }: { onDone: () => void }) {
  return (
    <Action
      title="Sign in Again"
      icon={Icon.Key}
      onAction={async () => {
        await store.forgetSession();
        onDone();
      }}
    />
  );
}

/** Deletes the key and the Clerk session from this Mac. The account and the phone keep everything. */
export function ForgetDeviceAction({ onForgotten }: { onForgotten: () => void }) {
  return (
    <Action
      title="Forget This Device"
      icon={Icon.Trash}
      style={Action.Style.Destructive}
      shortcut={{ modifiers: ["cmd", "shift"], key: "delete" }}
      onAction={async () => {
        const ok = await confirmAlert({
          title: "Forget this Mac?",
          message:
            "The encryption key and the sign-in are deleted from this Mac's Keychain. Your data and your phone are not touched. You can pair again any time.",
          primaryAction: { title: "Forget", style: Alert.ActionStyle.Destructive },
        });
        if (!ok) return;
        await forgetThisDevice();
        await showToast({ style: Toast.Style.Success, title: "This Mac is forgotten" });
        onForgotten();
      }}
    />
  );
}
