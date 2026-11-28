import type { NextConfig } from 'next'
import path from 'path'
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(__filename)

// Public address of the site (used for link previews / metadataBase).
// Priority: NEXT_PUBLIC_SITE_URL you set yourself (custom domain) -> Vercel's production domain -> localhost.
const siteUrl =
  process.env.NEXT_PUBLIC_SITE_URL ||
  (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '') ||
  'http://localhost:3000'

// Other devices on your Wi-Fi/LAN open the dev server by IP (http://192.168.x.x:3000)
// or by machine name. Next blocks its dev resources (/_next/*, HMR socket) from any
// host it doesn't know, which leaves the page blank/unresponsive on that device.
// Only the hostname is matched (no scheme/port); `*` stands for exactly one label.
// Extra hosts (e.g. a single-label Windows PC name like DESKTOP-ABC, or a tunnel) can
// be added without editing this file:  ALLOWED_DEV_ORIGINS=DESKTOP-ABC,*.ngrok-free.app
// (Dev only: ignored by `next build` and by Vercel.)
const lanDevOrigins = [
  '192.168.*.*',
  '10.*.*.*',
  ...Array.from({ length: 16 }, (_, i) => `172.${16 + i}.*.*`), // 172.16.0.0/12
  '169.254.*.*', // link-local
  '100.*.*.*', // Tailscale / CGNAT
  '*.local', // mDNS names such as my-pc.local
  '**.ts.net', // Tailscale MagicDNS
]
const extraDevOrigins = (process.env.ALLOWED_DEV_ORIGINS ?? '')
  .split(',')
  .map(host => host.trim())
  .filter(Boolean)

const nextConfig: NextConfig = {
  turbopack: {
    root: path.resolve(dirname),
  },
  images: {
    loader: 'custom',
    loaderFile: './figma-image-loader.ts',
  },
  // Don't block publishing or preview deploys on type errors if the emitted JS is valid
  typescript: {
    ignoreBuildErrors: true,
  },
  allowedDevOrigins: [...lanDevOrigins, ...extraDevOrigins],
  // Prerender source maps add ~100 MB per static build worker
  enablePrerenderSourceMaps: false,
  experimental: {
    // Caps static build workers (~250-380 MB each) to lower `next build` peak memory
    cpus: 2,
  },
  env: {
    // Public, non-secret values only. NEVER put keys/secrets here: they are inlined into the browser bundle.
    NEXT_PUBLIC_SITE_URL: siteUrl,
  },
}

export default nextConfig
