import { describe, expect, it } from "vitest";

import { formatDuration, LOCKED_NAME, minutesBetween } from "./format";

describe("format", () => {
  it("formats durations in hours and minutes", () => {
    expect(formatDuration(0)).toBe("0m");
    expect(formatDuration(45)).toBe("45m");
    expect(formatDuration(60)).toBe("1h");
    expect(formatDuration(135)).toBe("2h 15m");
  });

  it("never counts negative time", () => {
    const t = new Date("2026-12-24T10:00:00Z");
    expect(minutesBetween(t, new Date("2026-12-24T09:00:00Z"))).toBe(0);
    expect(minutesBetween(t, new Date("2026-12-24T11:30:00Z"))).toBe(90);
  });

  it("never says 'Unable to decrypt'", () => {
    expect(LOCKED_NAME).not.toMatch(/unable to decrypt/i);
  });
});
