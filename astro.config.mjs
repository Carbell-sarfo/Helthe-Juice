// astro.config.mjs
// @ts-check
import { defineConfig, envField } from 'astro/config';
import netlify from '@astrojs/netlify';
import tailwindcss from '@tailwindcss/vite';
import sitemap from '@astrojs/sitemap';
import path from "path";

export default defineConfig({
  output: 'server',
  adapter: netlify({
    edgeMiddleware: false,
  }),
  site: "https://helthejuice.com/",
  integrations: [
    sitemap(),
  ],
  env: {
    schema: {
      // Public: safe to ship to the browser (Firebase Web Config)
      PUBLIC_FIREBASE_API_KEY: envField.string({ context: 'client', access: 'public' }),
      PUBLIC_FIREBASE_AUTH_DOMAIN: envField.string({ context: 'client', access: 'public' }),
      PUBLIC_FIREBASE_PROJECT_ID: envField.string({ context: 'client', access: 'public' }),
      PUBLIC_FIREBASE_STORAGE_BUCKET: envField.string({ context: 'client', access: 'public' }),
      PUBLIC_FIREBASE_APP_ID: envField.string({ context: 'client', access: 'public' }),

      // Secret: server only, never reaches the browser
      FIREBASE_PROJECT_ID: envField.string({ context: 'server', access: 'secret' }),
      FIREBASE_CLIENT_EMAIL: envField.string({ context: 'server', access: 'secret' }),
      FIREBASE_PRIVATE_KEY: envField.string({ context: 'server', access: 'secret' }),
      PAYANGEL_PUBLIC_KEY: envField.string({ context: 'server', access: 'secret' }),
      PAYANGEL_PRIVATE_KEY: envField.string({ context: 'server', access: 'secret' }),
      PAYANGEL_API_URL: envField.string({
        context: 'server',
        access: 'secret',
        default: 'https://payment.payangel.com/api/create-transaction',
      }),
      PAYANGEL_WEBHOOK_SECRET: envField.string({ context: 'server', access: 'secret' }),
      STORE_CURRENCY: envField.string({ context: 'server', access: 'public', default: 'GHS' }),

      // mNotify SMS (optional so builds won't fail if omitted locally)
      MNOTIFY_API_KEY: envField.string({ context: 'server', access: 'secret', optional: true }),
      MNOTIFY_SENDER_ID: envField.string({
        context: 'server',
        access: 'secret',
        optional: true,
        default: 'HeltheJuice',
      }),
    },
  },
  vite: {
    plugins: [tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve('./src'),
      },
    },
  }
});