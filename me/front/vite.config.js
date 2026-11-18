import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const frontRoot = fileURLToPath(new URL(".", import.meta.url));
const srcRoot = fileURLToPath(new URL("./src", import.meta.url));

// Con FRONT_ROOT, el dev server sirve la página generada del vault con HMR.
const root = process.env.FRONT_ROOT ?? frontRoot;

const opencodePassword = process.env.OPENCODE_PASSWORD ?? "";
const opencodeHeaders = opencodePassword
  ? {
      authorization: `Basic ${Buffer.from(`opencode:${opencodePassword}`).toString("base64")}`,
    }
  : {};

const proxy = {
  "/api": "http://127.0.0.1:5174",
  "/merge": "http://127.0.0.1:5174",
  "/transcribe": process.env.TRANSCRIBE_URL ?? "http://127.0.0.1:8000",
  // La API de OpenCode, con la Basic Auth agregada del lado del servidor.
  "/opencode": {
    target: process.env.OPENCODE_URL ?? "http://127.0.0.1:4096",
    changeOrigin: true,
    rewrite: (path) => path.replace(/^\/opencode/, ""),
    headers: opencodeHeaders,
  },
};

// ngrok asigna dominios distintos; se aceptan sus sufijos y los extras por env.
const allowedHosts =
  process.env.FRONT_ALLOW_ALL_HOSTS === "true"
    ? true
    : [
        ".ngrok-free.app",
        ".ngrok-free.dev",
        ".ngrok.app",
        ".ngrok.dev",
        ...(process.env.FRONT_ALLOWED_HOSTS ?? "")
          .split(",")
          .map((host) => host.trim())
          .filter(Boolean),
      ];

export default defineConfig({
  root,
  // La página generada vive fuera del repo; los estáticos siguen acá.
  publicDir: fileURLToPath(new URL("./public", import.meta.url)),
  resolve: {
    // La página generada reutiliza los estilos del repo.
    alias: { "@front": srcRoot },
  },
  server: {
    port: 5173,
    // El front se publica por ngrok; sin esto Vite responde 403 a ese host.
    allowedHosts,
    // La página vive en el vault y su SCSS en el repo.
    fs: { allow: [root, frontRoot], deny: ["**/*.md"] },
    // El receptor de capturas escucha aparte, en loopback.
    proxy,
  },
  css: {
    preprocessorOptions: {
      scss: {
        // Bootstrap 5.3 todavía usa APIs de Sass marcadas como obsoletas
        silenceDeprecations: ["import", "global-builtin", "color-functions", "if-function"],
      },
    },
  },
});
