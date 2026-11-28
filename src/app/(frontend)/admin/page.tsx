'use client'

import dynamic from 'next/dynamic'

const AdminDashboard = dynamic(() => import('./admin-dashboard'), {
  ssr: false,
  loading: () => (
    <main aria-busy="true" aria-label="Loading admin" className="flex min-h-screen items-center justify-center bg-[#f8f9f6] font-sans text-[#30362f]">
      <p role="status" className="text-lg font-semibold">Opening the admin dashboard…</p>
    </main>
  ),
})

export default function AdminPage() {
  return <AdminDashboard />
}
