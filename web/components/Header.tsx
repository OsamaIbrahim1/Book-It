'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { useAuth } from '@/lib/auth';
import { useChat } from '@/lib/chat';
import { useI18n } from '@/lib/i18n';
import { useTheme } from '@/lib/theme';

function NavLink({ href, children }: { href: string; children: ReactNode }) {
  const path = usePathname();
  const active = path === href || path.startsWith(`${href}/`);
  return (
    <Link href={href} className={`nav-link${active ? ' active' : ''}`} aria-current={active ? 'page' : undefined}>
      {children}
    </Link>
  );
}

export function Header() {
  const { user, ready, logout } = useAuth();
  const { unread } = useChat();
  const { t, lang, setLang } = useI18n();
  const { theme, toggle } = useTheme();
  const themeLabel = theme === 'dark' ? t('common.theme.toLight') : t('common.theme.toDark');

  return (
    <header className="header">
      <Link href="/" className="brand">
        <span className="brand-mark" aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="5" width="18" height="16" rx="3" />
            <path d="M3 10h18M8 3v4M16 3v4M9 15l2 2 4-4" />
          </svg>
        </span>
        BookIt
      </Link>
      <nav>
        {ready && user ? (
          <>
            {user.role === 'PROVIDER' && <NavLink href="/provider">{t('nav.business')}</NavLink>}
            <NavLink href="/bookings">{t('nav.bookings')}</NavLink>
            {user.role !== 'ADMIN' && (
              <NavLink href="/messages">
                {t('nav.messages')}
                {unread > 0 && <span className="count-badge">{unread > 99 ? '99+' : unread}</span>}
              </NavLink>
            )}
            <span className="nav-user">{user.name}</span>
            <button className="link" onClick={() => void logout()}>
              {t('nav.logout')}
            </button>
          </>
        ) : (
          ready && (
            <>
              <NavLink href="/login">{t('nav.login')}</NavLink>
              <NavLink href="/register">{t('nav.signup')}</NavLink>
            </>
          )
        )}
        <span className="nav-sep" aria-hidden="true" />
        <button className="lang" onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}>
          {t('common.lang.switch')}
        </button>
        <button className="icon" onClick={toggle} aria-label={themeLabel} title={themeLabel}>
          {theme === 'dark' ? (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <circle cx="12" cy="12" r="4" />
              <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
            </svg>
          ) : (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />
            </svg>
          )}
        </button>
      </nav>
    </header>
  );
}
