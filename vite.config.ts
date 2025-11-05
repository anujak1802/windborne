import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/treasure": {
        target: "https://a.windbornesystems.com",
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/treasure/, "/treasure"),
      },
    },
  },
});
