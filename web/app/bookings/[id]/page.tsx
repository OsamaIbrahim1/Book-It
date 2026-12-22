'use client';

import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { formatWhen, startPayment } from '@/lib/actions';
import { api, money } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import type { MessageKey } from '@/lib/messages';
import type { Booking } from '@/lib/types';

export default function BookingPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { user, ready } = useAuth();
  const { t, locale, lang } = useI18n();
  const when = (iso: string) => formatWhen(iso, undefined, locale);
  const [booking, setBooking] = useState<Booking | null>(null);
  const [error, setError] = useState('');
  const [waiting, setWaiting] = useState(false);
  const polls = useRef(0);

  const load = useCallback(
    () =>
      api
        .get<Booking>(`/bookings/${id}`)
        .then((b) => {
          setBooking(b);
          return b;
        })
        .catch((e: Error) => {
          setError(e.message);
          return null;
        }),
    [id],
  );

  useEffect(() => {
    if (ready && user) void load();
  }, [ready, user, load]);

  // After paying, Stripe redirects here with ?paid=1. The webhook confirms the booking a moment later,
  // so the page checks every 2 seconds (up to 30 seconds) instead of trusting the redirect.
  useEffect(() => {
    if (!ready || !user) return;
    if (new URLSearchParams(window.location.search).get('paid') !== '1') return;
    setWaiting(true);
    const timer = setInterval(async () => {
      polls.current += 1;
      const b = await load();
      if ((b && b.status !== 'PENDING') || polls.current >= 15) {
        clearInterval(timer);
        setWaiting(false);
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [ready, user, load]);

  async function openChat(providerId: string) {
    setError('');
    try {
      const convo = await api.post<{ id: string }>('/chat/conversations', { providerId });
      router.push(`/messages?c=${convo.id}`);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (!ready) return null;
  if (!user) {
    return (
      <p>
        {t('bookings.loginPre')}<Link href="/login">{t('bookings.loginLink')}</Link>.
      </p>
    );
  }
  if (!booking) return error ? <p className="error">{error}</p> : <p className="muted">{t('common.loading')}</p>;

  return (
    <>
      <p>
        <Link href="/bookings">{lang === 'ar' ? '→ ' : '← '}{t('bookings.back')}</Link>
      </p>
      <h1>{booking.serviceTitle}</h1>
      <div className="card">
        <div className="row">
          <span className={`badge ${booking.status}`}>{t(`status.${booking.status}` as MessageKey)}</span>
          <strong className="price">{money(booking.priceCents, booking.currency, locale)}</strong>
        </div>
        <p>
          {booking.providerName}
          <br />
          {when(booking.startsAt)} {t('common.to')} {when(booking.endsAt)}
        </p>
        {booking.status === 'PENDING' && booking.expiresAt && (
          <p className="muted">{t('bookings.heldUntil', { when: when(booking.expiresAt) })}</p>
        )}
        {waiting && <p className="notice">{t('bookings.waiting')}</p>}
        {booking.status === 'CONFIRMED' && <p className="notice">{t('bookings.confirmed')}</p>}
        {error && <p className="error">{error}</p>}
        <div className="row" style={{ justifyContent: 'flex-start' }}>
          {booking.status === 'PENDING' && (
            <button onClick={() => void startPayment(booking.id).catch((e: Error) => setError(e.message))}>
              {t('bookings.pay')}
            </button>
          )}
          {(booking.status === 'PENDING' || booking.status === 'CONFIRMED') && (
            <button
              className="secondary"
              onClick={() =>
                void api
                  .patch(`/bookings/${booking.id}/cancel`)
                  .then(load)
                  .catch((e: Error) => setError(e.message))
              }
            >
              {t('bookings.cancelBooking')}
            </button>
          )}
          {user.role === 'CUSTOMER' && (
            <button className="secondary" onClick={() => void openChat(booking.providerId)}>
              {t('bookings.messageProvider')}
            </button>
          )}
          {user.role === 'PROVIDER' && <Link href="/messages">{t('bookings.messages')}</Link>}
        </div>
      </div>
    </>
  );
}
