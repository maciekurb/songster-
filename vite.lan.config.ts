// LAN hosting: same app config, exposed on all interfaces over HTTPS
// so phones on the network get camera access for QR scanning.
// For offline/server-independent PWA installation on phones, build first (`npm run build`)
// and serve with a trusted certificate (e.g. mkcert / Tailscale via SSL_CERT & SSL_KEY),
// because browsers refuse to register Service Workers on untrusted self-signed certificates.
import { readFileSync } from 'node:fs';
import { defineConfig, mergeConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import base from './vite.config';

const customHttps =
  process.env.SSL_CERT && process.env.SSL_KEY
    ? { cert: readFileSync(process.env.SSL_CERT), key: readFileSync(process.env.SSL_KEY) }
    : undefined;

export default mergeConfig(
  base,
  defineConfig({
    plugins: customHttps ? [] : [basicSsl()],
    server: { host: true, ...(customHttps ? { https: customHttps } : {}) },
    preview: { host: true, ...(customHttps ? { https: customHttps } : {}) },
  }),
);
