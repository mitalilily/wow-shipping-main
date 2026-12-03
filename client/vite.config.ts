import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import path from "path";
import { brand } from "./src/config/brand";
import { lightColors } from "./src/theme/theme";

/**
 * Injects brand identity into index.html from the single source of truth
 * (src/config/brand.ts) + theme palette (src/theme/theme.ts). Keeps the HTML
 * shell free of hardcoded brand strings/colors.
 */
function brandHtmlPlugin(): Plugin {
  const replacements: Record<string, string> = {
    "%BRAND_TITLE%": `${brand.name} — ${brand.tagline}`,
    "%BRAND_DESCRIPTION%": brand.seoDescription,
    "%BRAND_THEME_COLOR%": lightColors.primary,
  };
  return {
    name: "brand-html",
    transformIndexHtml(html) {
      return Object.entries(replacements).reduce(
        (acc, [token, value]) => acc.replaceAll(token, value),
        html,
      );
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const apiUrl = env.VITE_API_URL?.trim();
  const apiOrigin = apiUrl ? new URL(apiUrl).origin : undefined;
  const devPort = env.VITE_DEV_PORT ? Number(env.VITE_DEV_PORT) : undefined;

  return {
    plugins: [react(), brandHtmlPlugin()],
    resolve: {
      alias: { "@": path.resolve(__dirname, "./src") },
    },
    server: {
      port: devPort,
      strictPort: false,
      proxy: apiOrigin
        ? {
            "/api": {
              target: apiOrigin,
              changeOrigin: true,
              // The Vite server is the local same-origin API gateway. Its upstream
              // request is server-to-server; keep localhost's Origin out of the
              // production API's browser-origin allowlist check.
              configure(proxy) {
                proxy.on("proxyReq", (request) =>
                  request.removeHeader("origin"),
                );
              },
            },
            "/socket.io": { target: apiOrigin, changeOrigin: true, ws: true },
          }
        : undefined,
    },
  };
});
