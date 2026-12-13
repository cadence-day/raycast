export type CommandId = "my-day" | "activities" | "notes" | "add-note" | "record-hour" | "stats";

export interface EmptyState {
  title: string;
  description: string;
  actionTitle: string;
}

const WHAT: Record<CommandId, string> = {
  "my-day": "your day",
  activities: "your activities",
  notes: "your notes",
  "add-note": "a note field",
  "record-hour": "the hour recorder",
  stats: "your stats",
};

/** The "Not paired yet" state every command shows until pairing exists. Pure: no I/O. */
export function notPairedState(command: CommandId): EmptyState {
  return {
    title: "Not paired yet",
    description:
      `Pair this Mac with the Cadence app to see ${WHAT[command]}. ` +
      "Nothing is stored or fetched until you pair. Pairing is not available in this build.",
    actionTitle: "Pair with the Cadence App",
  };
}
