import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Outlet } from 'react-router'
import { useRealtime } from '@/app/realtime'
import { AnnouncementBanner } from '@/features/announcements/AnnouncementBanner'
import { SupportBanner } from '@/features/auth/components/SupportBanner'
import { useOfflineSync } from '@/features/pos/offline/useOfflineSync'
import { ReceiptPrintHost } from '@/features/receipt/print'
import { Sidebar } from './Sidebar'
import { Topbar } from './Topbar'

export function AppLayout() {
  const { t } = useTranslation()
  const [menuOpen, setMenuOpen] = useState(false)

  // Sends sales that were queued while offline, for as long as someone is signed in.
  useOfflineSync()
  // Live updates: new sales refresh the figures, stock alerts appear as toasts.
  useRealtime()

  return (
    <div className="flex h-screen overflow-hidden">
      <Sidebar open={menuOpen} onClose={() => setMenuOpen(false)} />
      <ReceiptPrintHost />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar onOpenMenu={() => setMenuOpen(true)} />
        {!window.isSecureContext && (
          <p role="status" className="bg-warning/15 px-4 py-2 text-sm sm:px-6">
            {t('layout.notSecure')}
          </p>
        )}
        <SupportBanner />
        <AnnouncementBanner />
        <main className="flex flex-1 flex-col overflow-y-auto p-4 sm:p-6">
          <Outlet />
        </main>
      </div>
    </div>
  )
}
