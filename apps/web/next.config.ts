import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  experimental: {
    // Panel tamamen tarayıcıda render edilir (mock durum localStorage'da, use(browser()) ile).
    // Otomatik instant-navigation doğrulaması bu yapıda her sayfada uyarı üretir; yalnızca
    // `instant` export eden segmentler doğrulansın.
    instantInsights: {
      validationLevel: "manual-warning",
    },
  },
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
