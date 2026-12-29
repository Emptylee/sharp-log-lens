import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  build: {
    target: 'es2022',
    // 产出 .vite/manifest.json，供 npm run size:check 精确核对
    // 「哪些 chunk 被首屏静态引用」（AC-8.2 / FR-016 / T405）
    manifest: true,
  },
});
