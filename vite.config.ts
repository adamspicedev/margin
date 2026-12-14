import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
  // Playwright imports the agent dynamically. Discovering it mid-test reloads the page and drops the desktop bridge.
  optimizeDeps: { include: ["@ui-sdk/react/agent"] },
  server: {
    port: 5173,
    proxy: { "/api": { target: "http://127.0.0.1:4317", changeOrigin: false } },
  },
});
