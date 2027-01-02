const hosted = process.env.STREAMIQ_PUBLIC === "1";
const apiPort = Number(process.env.STREAMIQ_DEMO_API_PORT || 8460);

export default {
  devIndicators: false,
  env: { NEXT_PUBLIC_STREAMIQ_HOSTED: hosted ? "1" : "" },
  ...(hosted ? { output: "export" } : {}),
  images: {
    unoptimized: hosted,
    remotePatterns: [
      new URL("https://a.espncdn.com/i/headshots/nba/players/full/*.png"),
    ],
    maximumRedirects: 0,
    minimumCacheTTL: 7 * 24 * 60 * 60,
  },
  async rewrites() {
    if (hosted) return [];
    return [
      {
        source: "/api/:path*",
        destination: `http://127.0.0.1:${apiPort}/api/:path*`,
      },
    ];
  },
};
