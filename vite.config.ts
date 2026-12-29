import { cloudflare } from "@cloudflare/vite-plugin";
import vinext from "vinext";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [vinext(), cloudflare({ viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] } })],
  // The local database lives in .wrangler. Watching it would reload the server after every write.
  server: { watch: { ignored: ["**/.wrangler/**", "**/dist/**", "**/plan/**"] } },
});
