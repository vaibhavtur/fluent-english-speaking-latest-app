import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],

  base: '/fluent-english-speaking-latest-app/',

  server: {
    port: 5173
  }
});