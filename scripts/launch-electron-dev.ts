import { spawn } from "node:child_process";

const url = "http://localhost:5173";

const waitForVite = async () => {
  for (let i = 0; i < 60; i += 1) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Vite is still starting
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for Vite at ${url}`);
};

await waitForVite();

const child = spawn("npx", ["electron", "."], {
  stdio: "inherit",
  env: { ...process.env, VITE_DEV_SERVER_URL: url },
});

child.on("exit", (code) => process.exit(code ?? 0));
