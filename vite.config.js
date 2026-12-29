import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "/classroom-9b-app/",
  plugins: [react()],
});
