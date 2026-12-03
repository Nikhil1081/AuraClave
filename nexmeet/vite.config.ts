import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  // Where `npm run dev` proxies /api and /socket.io. In production the frontend
  // talks to VITE_API_URL directly and no proxy is involved.
  const backend = env.VITE_DEV_API_PROXY || "http://localhost:5000";

  return {
    plugins: [react(), tailwindcss()],

    server: {
      port: 5173,
      proxy: {
        "/api": { target: backend, changeOrigin: true },
        // ws: true is required or the Socket.IO upgrade fails in development.
        "/socket.io": { target: backend, changeOrigin: true, ws: true },
        "/health": { target: backend, changeOrigin: true }
      }
    },

    build: {
      sourcemap: true,
      rollupOptions: {
        output: {
          // Split the heavy, rarely-changing dependencies into their own
          // chunks so they cache across deploys and the first paint is smaller.
          manualChunks: {
            react: ["react", "react-dom", "react-router-dom"],
            livekit: ["livekit-client"],
            realtime: ["socket.io-client"],
            icons: ["lucide-react"]
          }
        }
      }
    }
  };
});
