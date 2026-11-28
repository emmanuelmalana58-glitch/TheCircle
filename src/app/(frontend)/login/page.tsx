'use client'

import dynamic from 'next/dynamic'

// Client-only so browser autofill extensions can't mutate server-rendered inputs
// before hydration (same approach as the home page).
const LoginLanding = dynamic(() => import('./login-landing'), {
  ssr: false,
  loading: () => (
    <main aria-busy="true" aria-label="Loading sign in" className="flex min-h-screen items-center justify-center bg-[#f8f9f6] font-sans text-[#30362f]">
      <span className="h-10 w-10 rounded-full border-[8px] border-[#e9826b]" />
    </main>
  ),
})

export default function LoginPage() {
  return <LoginLanding />
}
