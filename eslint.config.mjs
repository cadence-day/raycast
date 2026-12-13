import { defineConfig } from "eslint/config";
import raycastConfig from "@raycast/eslint-config";

export default defineConfig([
  { ignores: ["dist/**", "raycast-env.d.ts"] },
  ...raycastConfig,
  {
    // Logs can leak names, notes, keys, tokens or envelopes: never allowed.
    rules: { "no-console": "error" },
  },
]);
