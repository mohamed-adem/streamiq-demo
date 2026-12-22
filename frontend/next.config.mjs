const apiPort = Number(process.env.STREAMIQ_DEMO_API_PORT || 8460);

export default {
  devIndicators: false,
  images: {
    remotePatterns: [
      new URL("https://a.espncdn.com/i/headshots/nba/players/full/*.png"),
    ],
    maximumRedirects: 0,
    minimumCacheTTL: 7 * 24 * 60 * 60,
  },
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `http://127.0.0.1:${apiPort}/api/:path*`,
      },
    ];
  },
};
