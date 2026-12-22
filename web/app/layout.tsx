import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { Header } from '@/components/Header';
import { AuthProvider } from '@/lib/auth';
import { ChatProvider } from '@/lib/chat';
import { I18nProvider, type Lang } from '@/lib/i18n';
import { ThemeProvider, type Theme } from '@/lib/theme';
import './globals.css';

export const metadata: Metadata = {
  title: 'BookIt',
  description: 'Book local service providers online',
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Language and theme live in cookies so the server renders the right direction and colours with no flash.
  const store = await cookies();
  const lang: Lang = store.get('lang')?.value === 'ar' ? 'ar' : 'en';
  const savedTheme = store.get('theme')?.value;
  const theme: Theme | null = savedTheme === 'dark' || savedTheme === 'light' ? savedTheme : null;

  return (
    <html lang={lang} dir={lang === 'ar' ? 'rtl' : 'ltr'} data-theme={theme ?? undefined}>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&display=swap"
        />
      </head>
      <body>
        <I18nProvider initialLang={lang}>
          <ThemeProvider initial={theme}>
            <AuthProvider>
              <ChatProvider>
                <Header />
                <main className="container">{children}</main>
              </ChatProvider>
            </AuthProvider>
          </ThemeProvider>
        </I18nProvider>
      </body>
    </html>
  );
}
