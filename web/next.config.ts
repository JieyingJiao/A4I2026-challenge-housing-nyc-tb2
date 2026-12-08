import type { NextConfig } from "next";

const isWindows = process.platform === "win32";

const nextConfig: NextConfig = {
  output: "standalone",
  serverExternalPackages: ["@google-cloud/bigquery", "ws"],
  allowedDevOrigins: [
    "**.cloudshell.dev",
    "**.cloudworkstations.dev",
    "3000-cs-a494ce45-4ce2-4dd7-8c1d-d01c25bb8ef2.ql-us-east1-khph.cloudshell.dev",
  ],
  ...(isWindows
    ? {
        experimental: {
          turbopackPluginRuntimeStrategy: "forceWorkerThreads",
        },
      }
    : {}),
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
