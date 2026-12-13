import { describe, expect, it } from "vitest";
import { type CommandId, notPairedState } from "./empty-state";

const ALL: CommandId[] = ["my-day", "activities", "notes", "add-note", "record-hour", "stats"];

describe("notPairedState", () => {
  it("always says not paired and offers the pairing action", () => {
    for (const id of ALL) {
      const s = notPairedState(id);
      expect(s.title).toBe("Not paired yet");
      expect(s.actionTitle).toBe("Pair with the Cadence App");
    }
  });

  it("names what the command would show", () => {
    expect(notPairedState("stats").description).toContain("your stats");
    expect(notPairedState("add-note").description).toContain("a note field");
  });

  it("says nothing is fetched or stored", () => {
    expect(notPairedState("my-day").description).toContain("Nothing is stored or fetched");
  });
});
