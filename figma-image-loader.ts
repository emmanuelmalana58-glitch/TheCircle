'use client'

// Media is served by our own authenticated /circle-media route (or external
// URLs), so the source is passed through unchanged.
export default function imageLoader({ src }: { src: string; width?: number; quality?: number }) {
  return src
}
