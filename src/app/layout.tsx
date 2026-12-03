'use client';

import React, { useState, useEffect } from 'react';
import { usePathname } from 'next/navigation';
import Navbar from '@/components/layout/Navbar';
import Sidebar from '@/components/layout/Sidebar';
import CommandPalette from '@/components/CommandPalette';
import ClientErrorReporter from '@/components/ClientErrorReporter';
import '@/app/globals.css';

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const isLoginPage = pathname === '/login';

  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [academicYears, setAcademicYears] = useState<any[]>([]);
  const [activeTa, setActiveTa] = useState('2026/2027');

  const syncUserSession = () => {
    const savedUser = localStorage.getItem('sisma_user');
    if (savedUser) {
      try {
        setCurrentUser(JSON.parse(savedUser));
      } catch (e) {
        console.error(e);
      }
    } else {
      setCurrentUser(null);
    }
  };

  useEffect(() => {
    // Ensure legacy dark-mode class/storage is cleared for consistent soft-light theme
    document.documentElement.classList.remove('dark');
    localStorage.removeItem('theme');
    syncUserSession();

    window.addEventListener('storage', syncUserSession);
    return () => window.removeEventListener('storage', syncUserSession);
  }, [pathname]);

  // Dynamic Session Timeout & Inactivity Manager (from Pengaturan.sessionTimeoutMinutes)
  useEffect(() => {
    if (isLoginPage) return;

    const savedUserRaw = localStorage.getItem('sisma_user');
    if (!savedUserRaw) return;

    let timeoutMinutes = 30;
    try {
      const parsed = JSON.parse(savedUserRaw);
      if (parsed?.sessionTimeoutMinutes) {
        timeoutMinutes = Math.max(1, Number(parsed.sessionTimeoutMinutes));
      }
    } catch {
      // fallback 30 minutes
    }

    let isLoggingOut = false;
    let lastHeartbeatAt = Date.now();
    let lastWriteAt = 0;

    if (!localStorage.getItem('sisma_last_activity')) {
      localStorage.setItem('sisma_last_activity', String(Date.now()));
    }

    const triggerTimeoutLogout = async () => {
      if (isLoggingOut) return;
      isLoggingOut = true;
      localStorage.removeItem('sisma_user');
      localStorage.removeItem('sisma_last_activity');
      try {
        await fetch('/api/auth/logout', { method: 'POST' });
      } catch {
        // ignore
      }
      window.location.href = '/login?timeout=1';
    };

    // Sync latest timeout setting from server & verify server cookie is still valid
    fetch('/api/auth/session')
      .then(async (res) => {
        if (res.status === 401) {
          await triggerTimeoutLogout();
          return;
        }
        const data = await res.json();
        if (data?.sessionTimeoutMinutes) {
          timeoutMinutes = Math.max(1, Number(data.sessionTimeoutMinutes));
        }
      })
      .catch(() => {});

    const updateActivity = () => {
      const now = Date.now();
      if (now - lastWriteAt >= 5000) {
        lastWriteAt = now;
        localStorage.setItem('sisma_last_activity', String(now));
      }
      if (now - lastHeartbeatAt >= 2 * 60 * 1000) {
        lastHeartbeatAt = now;
        fetch('/api/auth/session', { method: 'POST' })
          .then(async (res) => {
            if (res.status === 401) {
              await triggerTimeoutLogout();
              return;
            }
            const data = await res.json();
            if (data?.sessionTimeoutMinutes) {
              timeoutMinutes = Math.max(1, Number(data.sessionTimeoutMinutes));
            }
          })
          .catch(() => {});
      }
    };

    const checkInactivity = () => {
      const savedUser = localStorage.getItem('sisma_user');
      if (!savedUser) return;
      const lastAct = Number(localStorage.getItem('sisma_last_activity') || Date.now());
      const timeoutMs = timeoutMinutes * 60 * 1000;
      if (Date.now() - lastAct >= timeoutMs) {
        triggerTimeoutLogout();
      }
    };

    window.addEventListener('mousemove', updateActivity);
    window.addEventListener('keydown', updateActivity);
    window.addEventListener('click', updateActivity);
    window.addEventListener('scroll', updateActivity);
    window.addEventListener('touchstart', updateActivity);
    window.addEventListener('focus', checkInactivity);
    document.addEventListener('visibilitychange', checkInactivity);

    const interval = setInterval(checkInactivity, 10000);

    return () => {
      window.removeEventListener('mousemove', updateActivity);
      window.removeEventListener('keydown', updateActivity);
      window.removeEventListener('click', updateActivity);
      window.removeEventListener('scroll', updateActivity);
      window.removeEventListener('touchstart', updateActivity);
      window.removeEventListener('focus', checkInactivity);
      document.removeEventListener('visibilitychange', checkInactivity);
      clearInterval(interval);
    };
  }, [isLoginPage, pathname]);

  useEffect(() => {
    fetch('/api/master/tahun-ajaran')
      .then((res) => res.json())
      .then((data) => {
        if (data.tahunAjaranList) {
          setAcademicYears(data.tahunAjaranList);
          const active = data.tahunAjaranList.find((t: any) => t.status === 'AKTIF');
          if (active) setActiveTa(active.tahunAjaran);
        }
      })
      .catch((err) => console.error(err));
  }, []);

  return (
    <html lang="id">
      <head>
        <title>SISMA - Sistem Informasi Keuangan Sekolah</title>
        <meta name="description" content="Aplikasi Kelola SPP & Keuangan Sekolah SMA Swasta Persiapan Stabat" />
        <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1" />
        <link rel="icon" href="/logo_sisma.png" type="image/png" />
        <link rel="shortcut icon" href="/logo_sisma.png" type="image/png" />
        <link rel="apple-touch-icon" href="/logo_sisma.png" />
      </head>
      <body className="bg-canvas text-slate-800 h-screen w-screen overflow-hidden flex flex-col font-sans">
        {!isLoginPage && (
          <Navbar
            onOpenCommandPalette={() => setCommandPaletteOpen(true)}
            onToggleMobileMenu={() => setMobileMenuOpen(!mobileMenuOpen)}
            currentUser={currentUser}
            academicYears={academicYears}
            activeTa={activeTa}
            onTaChange={(ta) => setActiveTa(ta)}
          />
        )}

        <div className={`flex-1 flex overflow-hidden w-full ${isLoginPage ? 'h-screen' : 'h-[calc(100vh-4rem)]'}`}>
          {!isLoginPage && (
            <Sidebar
              userRole={currentUser?.level || 'admin'}
              isOpenMobile={mobileMenuOpen}
              onCloseMobile={() => setMobileMenuOpen(false)}
            />
          )}

          <main className={`flex-1 overflow-y-auto bg-canvas ${isLoginPage ? 'p-0' : 'p-3 sm:p-4 md:p-6'} transition-all h-full max-w-full overflow-x-hidden`}>
            {children}
          </main>
        </div>

        <CommandPalette
          isOpen={commandPaletteOpen}
          onClose={() => setCommandPaletteOpen(false)}
        />
        <ClientErrorReporter />
      </body>
    </html>
  );
}
