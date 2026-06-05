import { defineConfig } from "vite";

export default defineConfig({
  server: {
    proxy: {
      "/api/binance": {
        target: "https://eapi.binance.com",
        changeOrigin: true,
        secure: true,
        rewrite: (path) => path.replace(/^\/api\/binance/, "")
      },
      "/api/binance-futures": {
        target: "https://fapi.binance.com",
        changeOrigin: true,
        secure: true,
        rewrite: (path) => path.replace(/^\/api\/binance-futures/, "")
      }
    }
  }
});
