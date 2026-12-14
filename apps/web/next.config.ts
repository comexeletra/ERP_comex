import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  agentRules: false,
  // End to End moved into Indicadores; saved links keep working, and Next carries their query over.
  redirects: async () => [
    { source: "/end-to-end/model", destination: "/reports/end-to-end", permanent: false },
    { source: "/end-to-end/:path*", destination: "/reports/end-to-end/:path*", permanent: false },
  ],
};

export default nextConfig;
