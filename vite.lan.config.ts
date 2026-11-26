// LAN hosting: same app config, exposed on all interfaces over HTTPS
// (self-signed) so phones on the network get camera access for QR scanning.
import { defineConfig, mergeConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';
import base from './vite.config';

export default mergeConfig(
  base,
  defineConfig({
    plugins: [basicSsl()],
    server: { host: true },
    preview: { host: true },
  }),
);
