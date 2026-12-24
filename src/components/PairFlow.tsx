import { Action, ActionPanel, Detail, Form, Icon, showToast, Toast } from "@raycast/api";
import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";

import { fetchPublishedKeys } from "../api/cadence";
import { ClerkError, type ClerkSession } from "../api/clerk";
import { clerkFor, graphqlConfig, store, tokenSource, type Settings } from "../lib/context";
import { realtimeTransport } from "../pairing/realtime";
import { startPairing, type PairingEvent, type PairingSession } from "../pairing/session";

const PHONE_STEPS =
  "On your iPhone, open **Cadence > Settings > Encryption > Link new device** and scan this code " +
  "(or choose to type the code below).";

const CLONE_WARNING =
  "This Mac will hold your account's encryption key and read all your activity names and notes. " +
  "Only this Mac can forget it (**Forget This Device**); your phone cannot remove it yet.";

type Step =
  { kind: "email" } | { kind: "code"; signInId: string; email: string } | { kind: "pairing"; session: ClerkSession };

/** Sign in with Clerk (email code), then pair by QR with the phone. Calls `onPaired` when the key is in the Keychain. */
export function PairFlow({
  settings,
  session,
  onPaired,
}: {
  settings: Settings;
  session: ClerkSession | null;
  onPaired: () => void;
}) {
  const [step, setStep] = useState<Step>(session ? { kind: "pairing", session } : { kind: "email" });
  const clerk = useRef(clerkFor(settings, session));

  if (step.kind === "email") {
    return (
      <Form
        navigationTitle="Pair with Cadence"
        actions={
          <ActionPanel>
            <Action.SubmitForm
              title="Send Code"
              icon={Icon.Envelope}
              onSubmit={async ({ email }: { email: string }) => {
                const toast = await showToast({ style: Toast.Style.Animated, title: "Sending a code…" });
                try {
                  const signInId = await clerk.current.startEmailCode(email);
                  toast.style = Toast.Style.Success;
                  toast.title = "Code sent. Check your email.";
                  setStep({ kind: "code", signInId, email });
                } catch (error) {
                  toast.style = Toast.Style.Failure;
                  toast.title = error instanceof ClerkError ? error.message : "Could not start sign-in";
                }
              }}
            />
          </ActionPanel>
        }
      >
        <Form.Description
          title="Step 1 of 2"
          text="Sign in to your Cadence account. Clerk emails you a one-time code."
        />
        <Form.TextField id="email" title="Email" placeholder="you@example.com" autoFocus />
        <Form.Description
          title="Step 2 of 2"
          text="Scan a QR code with Cadence on your iPhone to bring your key to this Mac."
        />
      </Form>
    );
  }

  if (step.kind === "code") {
    return (
      <Form
        navigationTitle="Pair with Cadence"
        actions={
          <ActionPanel>
            <Action.SubmitForm
              title="Verify Code"
              icon={Icon.Key}
              onSubmit={async ({ code }: { code: string }) => {
                const toast = await showToast({ style: Toast.Style.Animated, title: "Signing in…" });
                try {
                  const signedIn = await clerk.current.verifyEmailCode(step.signInId, code);
                  await store.saveSession(signedIn);
                  toast.style = Toast.Style.Success;
                  toast.title = "Signed in";
                  // Signing in again after the session expired: the key is already here.
                  const kept = await store.identity();
                  if (kept?.accountId === signedIn.userId) onPaired();
                  else setStep({ kind: "pairing", session: signedIn });
                } catch (error) {
                  toast.style = Toast.Style.Failure;
                  toast.title = error instanceof ClerkError ? error.message : "Could not sign in";
                }
              }}
            />
            <Action title="Use Another Email" icon={Icon.ArrowLeft} onAction={() => setStep({ kind: "email" })} />
          </ActionPanel>
        }
      >
        <Form.Description title="Code sent" text={`Enter the code sent to ${step.email}.`} />
        <Form.TextField id="code" title="Code" placeholder="123456" autoFocus />
      </Form>
    );
  }

  return (
    <QrPairing
      settings={settings}
      session={step.session}
      onPaired={onPaired}
      onSignOut={() => setStep({ kind: "email" })}
    />
  );
}

function QrPairing({
  settings,
  session,
  onPaired,
  onSignOut,
}: {
  settings: Settings;
  session: ClerkSession;
  onPaired: () => void;
  onSignOut: () => void;
}) {
  const [event, setEvent] = useState<PairingEvent | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const pairing = useRef<PairingSession | null>(null);

  useEffect(() => {
    setEvent(null);
    setQr(null);
    const config = graphqlConfig(settings, session);
    const token = tokenSource(settings, session);
    const live = startPairing({
      accountId: session.userId,
      transport: realtimeTransport(settings.supabaseUrl, settings.supabaseKey, token),
      fetchPublished: () => fetchPublishedKeys(config, session.userId),
      save: (identity) => store.saveIdentity(identity),
      onEvent: (e) => {
        setEvent(e);
        if (e.type === "waiting") {
          // In memory only, never written to disk. The key in it is ephemeral and public.
          QRCode.toDataURL(e.url, { margin: 1, width: 360, errorCorrectionLevel: "M" }).then(setQr, () => setQr(null));
        }
        if (e.type === "complete") {
          void showToast({ style: Toast.Style.Success, title: "This Mac is paired" });
          onPaired();
        }
      },
    });
    pairing.current = live;
    return () => live.cancel();
  }, [attempt]);

  const retry = <Action title="Start Again" icon={Icon.RotateClockwise} onAction={() => setAttempt((n) => n + 1)} />;
  const signOut = (
    <Action
      title="Use Another Account"
      icon={Icon.Logout}
      onAction={async () => {
        await store.forget();
        onSignOut();
      }}
    />
  );

  if (!event) return <Detail isLoading markdown="Opening a private pairing channel…" />;

  if (event.type === "error") {
    return (
      <Detail
        markdown={`## Pairing stopped\n\n${event.message}`}
        actions={
          <ActionPanel>
            {retry}
            {signOut}
          </ActionPanel>
        }
      />
    );
  }

  if (event.type === "fingerprint" || event.type === "awaiting-payload") {
    const waitingForPhone = event.type === "awaiting-payload";
    const numbers = event.type === "fingerprint" ? event.fingerprint : null;
    return (
      <Detail
        markdown={
          waitingForPhone
            ? `## Waiting for your phone\n\nTap **Confirm & link** on your phone. Keep this window open.`
            : `## Do these numbers match your phone?\n\n# \`${numbers}\`\n\nOnly continue if every group is the same on both screens.\n\n> ${CLONE_WARNING}`
        }
        actions={
          waitingForPhone ? undefined : (
            <ActionPanel>
              <Action
                title="The Numbers Match"
                icon={Icon.Check}
                onAction={() => pairing.current?.confirmFingerprint()}
              />
              <Action
                title="They Don't Match"
                icon={Icon.XMarkCircle}
                style={Action.Style.Destructive}
                onAction={() => pairing.current?.rejectFingerprint()}
              />
            </ActionPanel>
          )
        }
      />
    );
  }

  if (event.type === "complete") return <Detail markdown="## Paired\n\nThis Mac can now read your Cadence data." />;

  return (
    <Detail
      isLoading={!qr}
      markdown={`## Pair this Mac\n\n${PHONE_STEPS}\n\n${qr ? `![Pairing QR code](${qr})` : ""}\n\nCode: \`${event.manualCode}\`\n\nThe code expires in 2 minutes. Keep this window open.`}
      actions={
        <ActionPanel>
          {retry}
          <Action.CopyToClipboard title="Copy Code" content={event.manualCode} />
          {signOut}
        </ActionPanel>
      }
    />
  );
}
