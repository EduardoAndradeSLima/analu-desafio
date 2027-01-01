import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  outputFileTracingRoot: path.join(import.meta.dirname, "../.."),
  transpilePackages: ["@analu/core", "@analu/api"],
  serverExternalPackages: ["node:sqlite", "bun:sqlite"],
  async rewrites() {
    return [
      { source: "/professionals", destination: "/api/professionals" },
      { source: "/professionals/:path*", destination: "/api/professionals/:path*" },
      { source: "/appointments", destination: "/api/appointments" },
      { source: "/appointments/:path*", destination: "/api/appointments/:path*" },
      { source: "/conversations", destination: "/api/conversations" },
      { source: "/conversations/:path*", destination: "/api/conversations/:path*" },
    ];
  },
  webpack: (config, { isServer }) => {
    if (isServer) {
      config.externals = config.externals || [];
      if (Array.isArray(config.externals)) {
        config.externals.push("node:sqlite", "bun:sqlite");
      }
    }
    config.resolve.extensionAlias = {
      ".js": [".ts", ".tsx", ".js", ".jsx"],
      ".mjs": [".mts", ".mjs"],
    };
    return config;
  },
};

export default nextConfig;
