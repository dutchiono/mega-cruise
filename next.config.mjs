import { fileURLToPath } from 'node:url';
import path from 'node:path';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Custom dev servers must select their cache here: Next's router reloads this
  // config and does not retain the programmatic `conf.distDir` override.
  distDir: process.env.MEGA_CRUISE_DIST_DIR || '.next',
  typescript: { tsconfigPath: process.env.MEGA_CRUISE_TSCONFIG_PATH || 'tsconfig.json' },
  output: 'export',
  images: { unoptimized: true },
  reactStrictMode: true,
  outputFileTracingRoot: __dirname,
};

export default nextConfig;
