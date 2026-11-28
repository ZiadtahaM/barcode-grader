import { defineConfig } from "vite";
// npm run demo:build -> demo/dist, a static site (relative paths, so it works under a GitHub Pages subpath)
export default defineConfig({ root: import.meta.dirname, base: "./", worker: { format: "es" }, build: { outDir: "dist", emptyOutDir: true, target: "es2022" } });
