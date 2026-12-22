'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { formatWhen } from '@/lib/actions';
import { api, money } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';
import type { MessageKey } from '@/lib/messages';
import type { Booking, Paginated, Service, TimeOffItem } from '@/lib/types';

const DAY_INDEXES = [0, 1, 2, 3, 4, 5, 6];
type T = (key: MessageKey, vars?: Record<string, string | number>) => string;

interface Rule {
  dayOfWeek: number;
  startMinute: number;
  endMinute: number;
}
interface WindowState {
  start: string;
  end: string;
}
interface DayState {
  enabled: boolean;
  windows: WindowState[];
}

const DEFAULT_WINDOW: WindowState = { start: '09:00', end: '17:00' };

const toTime = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

export default function ProviderPage() {
  const { user, ready } = useAuth();
  const { t } = useI18n();
  if (!ready) return null;
  if (!user || user.role !== 'PROVIDER') {
    return (
      <p>
        {t('provider.only1')}<Link href="/login">{t('provider.only2')}</Link>{t('provider.only3')}
      </p>
    );
  }
  return (
    <>
      <h1>{t('provider.title')}</h1>
      <ServicesSection />
      <HoursSection />
      <TimeOffSection />
      <BookingsSection />
    </>
  );
}

function ServicesSection() {
  const { t, locale } = useI18n();
  const [providerId, setProviderId] = useState('');
  const [items, setItems] = useState<Service[]>([]);
  const [title, setTitle] = useState('');
  const [price, setPrice] = useState('25');
  const [duration, setDuration] = useState('60');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const me = await api.get<{ id: string }>('/providers/me');
      setProviderId(me.id);
      const res = await api.get<Paginated<Service>>(`/services?providerId=${me.id}&limit=50&sort=newest`);
      setItems(res.items);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function create(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      await api.post('/services', {
        title,
        priceCents: Math.round(Number(price) * 100),
        durationMin: Number(duration),
      });
      setTitle('');
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function remove(id: string) {
    setError('');
    try {
      await api.del(`/services/${id}`);
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <section>
      <h2>{t('provider.services')}</h2>
      {items.length === 0 && providerId && <p className="muted">{t('provider.noServices')}</p>}
      {items.map((s) => (
        <div key={s.id} className="card row">
          <div>
            <strong>{s.title}</strong>
            <div className="muted">
              {money(s.priceCents, s.currency, locale)} · {t('common.min', { n: s.durationMin })}
            </div>
          </div>
          <button className="secondary" onClick={() => void remove(s.id)}>
            {t('common.remove')}
          </button>
        </div>
      ))}
      <form className="card stack" style={{ maxWidth: 'none' }} onSubmit={create}>
        <strong>{t('provider.addService')}</strong>
        <div className="filters">
          <input placeholder={t('provider.titlePh')} value={title} onChange={(e) => setTitle(e.target.value)} required minLength={3} />
          <input type="number" min={1} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} style={{ width: 100 }} title="USD" />
          <input type="number" min={15} max={480} step={5} value={duration} onChange={(e) => setDuration(e.target.value)} style={{ width: 100 }} title={t('common.min', { n: '' }).trim()} />
          <button>{t('provider.add')}</button>
        </div>
        <span className="muted">{t('provider.serviceHint')}</span>
      </form>
      {error && <p className="error">{error}</p>}
    </section>
  );
}

// Checks one day: every window must end after it starts and windows must not overlap.
function validateDay(t: T, name: string, windows: WindowState[]): string | null {
  const parsed = windows.map((w) => ({ start: toMinutes(w.start), end: toMinutes(w.end) }));
  for (const w of parsed) {
    if (Number.isNaN(w.start) || Number.isNaN(w.end)) return t('provider.err.fill', { day: name });
    if (w.start >= w.end) return t('provider.err.order', { day: name });
  }
  const sorted = [...parsed].sort((x, y) => x.start - y.start);
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].start < sorted[i - 1].end) return t('provider.err.overlap', { day: name });
  }
  return null;
}

function timeZones(): string[] {
  try {
    return (Intl as unknown as { supportedValuesOf: (key: string) => string[] }).supportedValuesOf('timeZone');
  } catch {
    return ['Africa/Cairo', 'Asia/Riyadh', 'Asia/Dubai', 'Europe/London', 'Europe/Berlin', 'America/New_York', 'UTC'];
  }
}

function HoursSection() {
  const { t } = useI18n();
  const dayName = (i: number) => t(`day.${i}` as MessageKey);
  const [days, setDays] = useState<DayState[]>(
    DAY_INDEXES.map((_, i) => ({ enabled: i <= 4, windows: [{ ...DEFAULT_WINDOW }] })),
  );
  const [timezone, setTimezone] = useState('');
  const [zones] = useState(timeZones);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    api
      .get<{ rules: Rule[] }>('/providers/me/availability')
      .then(({ rules }) => {
        if (rules.length === 0) return;
        const next: DayState[] = DAY_INDEXES.map(() => ({ enabled: false, windows: [] }));
        for (const r of rules) {
          next[r.dayOfWeek].enabled = true;
          next[r.dayOfWeek].windows.push({ start: toTime(r.startMinute), end: toTime(r.endMinute) });
        }
        setDays(next.map((d) => (d.windows.length === 0 ? { ...d, windows: [{ ...DEFAULT_WINDOW }] } : d)));
      })
      .catch((e: Error) => setError(e.message));
    api
      .get<{ timezone: string }>('/providers/me')
      .then((me) => setTimezone(me.timezone))
      .catch(() => undefined);
  }, []);

  function updateDay(i: number, patch: Partial<DayState>) {
    setDays((list) => list.map((d, idx) => (idx === i ? { ...d, ...patch } : d)));
  }
  function updateWindow(i: number, w: number, patch: Partial<WindowState>) {
    setDays((list) =>
      list.map((d, idx) =>
        idx === i ? { ...d, windows: d.windows.map((x, wi) => (wi === w ? { ...x, ...patch } : x)) } : d,
      ),
    );
  }
  function addWindow(i: number) {
    setDays((list) =>
      list.map((d, idx) => {
        if (idx !== i) return d;
        // Start the new window where the last one ends, for one more hour.
        const last = d.windows[d.windows.length - 1];
        const start = last ? Math.min(toMinutes(last.end), 23 * 60) : 9 * 60;
        return { ...d, windows: [...d.windows, { start: toTime(start), end: toTime(Math.min(start + 60, 1439)) }] };
      }),
    );
  }
  function removeWindow(i: number, w: number) {
    setDays((list) =>
      list.map((d, idx) => {
        if (idx !== i) return d;
        const windows = d.windows.filter((_, wi) => wi !== w);
        return windows.length === 0 ? { ...d, enabled: false, windows: [{ ...DEFAULT_WINDOW }] } : { ...d, windows };
      }),
    );
  }
  function copyToAll(i: number) {
    setDays((list) => list.map((d) => (d.enabled ? { ...d, windows: list[i].windows.map((w) => ({ ...w })) } : d)));
  }

  async function save() {
    setError('');
    setMessage('');
    for (let i = 0; i < days.length; i++) {
      if (!days[i].enabled) continue;
      const problem = validateDay(t, dayName(i), days[i].windows);
      if (problem) return setError(problem);
    }
    const rules = days.flatMap((d, i) =>
      d.enabled ? d.windows.map((w) => ({ dayOfWeek: i, startMinute: toMinutes(w.start), endMinute: toMinutes(w.end) })) : [],
    );
    try {
      await api.put('/providers/me/availability', { rules });
      setMessage(t('provider.hoursSaved'));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function saveTimezone(next: string) {
    setError('');
    setMessage('');
    const previous = timezone;
    setTimezone(next);
    try {
      await api.patch('/providers/me', { timezone: next });
      setMessage(t('provider.tzSaved'));
    } catch (e) {
      setTimezone(previous);
      setError((e as Error).message);
    }
  }

  return (
    <section>
      <h2>{t('provider.hours')}</h2>
      <div className="card">
        <label style={{ maxWidth: 320, marginBottom: 12 }}>
          {t('provider.timezone')}
          <select value={timezone} onChange={(e) => void saveTimezone(e.target.value)} disabled={!timezone}>
            {!zones.includes(timezone) && timezone && <option value={timezone}>{timezone}</option>}
            {zones.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
        </label>
        <p className="muted" style={{ marginTop: 0 }}>
          {t('provider.tzHint')}
        </p>

        {days.map((d, i) => (
          <div key={i} className="hours-row">
            <label className="hours-day">
              <input type="checkbox" checked={d.enabled} onChange={(e) => updateDay(i, { enabled: e.target.checked })} />
              {dayName(i)}
            </label>
            {d.enabled ? (
              <div className="hours-windows">
                {d.windows.map((w, wi) => (
                  <div key={wi} className="hours-window">
                    <input type="time" value={w.start} onChange={(e) => updateWindow(i, wi, { start: e.target.value })} aria-label={`${dayName(i)} ↦`} />
                    {t('common.to')}
                    <input type="time" value={w.end} onChange={(e) => updateWindow(i, wi, { end: e.target.value })} aria-label={`${dayName(i)} ↤`} />
                    <button type="button" className="secondary small" onClick={() => removeWindow(i, wi)}>
                      {t('common.remove')}
                    </button>
                  </div>
                ))}
                <div className="hours-window">
                  <button type="button" className="secondary small" onClick={() => addWindow(i)}>
                    {t('provider.addWindow')}
                  </button>
                  <button type="button" className="secondary small" onClick={() => copyToAll(i)}>
                    {t('provider.copyAll')}
                  </button>
                </div>
              </div>
            ) : (
              <span className="muted" style={{ paddingTop: 6 }}>
                {t('common.closed')}
              </span>
            )}
          </div>
        ))}
        <button onClick={() => void save()}>{t('provider.saveHours')}</button>
        {message && <p className="notice">{message}</p>}
        {error && <p className="error">{error}</p>}
      </div>
    </section>
  );
}

function todayLocal() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function TimeOffSection() {
  const { t } = useI18n();
  const [items, setItems] = useState<TimeOffItem[]>([]);
  const [date, setDate] = useState('');
  const [closed, setClosed] = useState(true);
  const [start, setStart] = useState('10:00');
  const [end, setEnd] = useState('14:00');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(() => {
    api
      .get<{ items: TimeOffItem[] }>('/providers/me/time-off')
      .then((res) => setItems(res.items))
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError('');
    setMessage('');
    if (!date) return setError(t('provider.pickDate'));
    const windows = closed ? [] : [{ startMinute: toMinutes(start), endMinute: toMinutes(end) }];
    if (!closed && windows[0].startMinute >= windows[0].endMinute) return setError(t('provider.endAfter'));
    try {
      const res = await api.put<{ affectedBookings: number }>('/providers/me/time-off', { date, windows });
      setMessage(
        res.affectedBookings > 0
          ? t('provider.savedAffected', { n: res.affectedBookings })
          : t('provider.saved'),
      );
      setDate('');
      load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function remove(d: string) {
    setError('');
    setMessage('');
    try {
      const res = await api.del<{ items: TimeOffItem[] }>(`/providers/me/time-off/${d}`);
      setItems(res.items);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <section>
      <h2>{t('provider.timeOff')}</h2>
      {items.length === 0 && <p className="muted">{t('provider.noTimeOff')}</p>}
      {items.map((it) => (
        <div key={it.date} className="card row">
          <div>
            <strong>{it.date}</strong>
            <div className="muted">
              {it.closed ? t('provider.closedAllDay') : it.windows.map((w) => `${toTime(w.startMinute)} ${t('common.to')} ${toTime(w.endMinute)}`).join(', ')}
            </div>
          </div>
          <button className="secondary" onClick={() => void remove(it.date)}>
            {t('common.remove')}
          </button>
        </div>
      ))}
      <form className="card stack" style={{ maxWidth: 'none' }} onSubmit={(e) => void save(e)}>
        <strong>{t('provider.timeOffForm')}</strong>
        <div className="filters">
          <input type="date" value={date} min={todayLocal()} onChange={(e) => setDate(e.target.value)} required />
          <label className="check">
            <input type="checkbox" checked={closed} onChange={(e) => setClosed(e.target.checked)} />
            {t('provider.closedAllDay')}
          </label>
          {!closed && (
            <span className="hours-window">
              <input type="time" value={start} onChange={(e) => setStart(e.target.value)} aria-label={`${t('common.to')} ↦`} />
              {t('common.to')}
              <input type="time" value={end} onChange={(e) => setEnd(e.target.value)} aria-label={`${t('common.to')} ↤`} />
            </span>
          )}
          <button>{t('common.save')}</button>
        </div>
        <span className="muted">
          {t('provider.timeOffHint')}
        </span>
        {message && <p className="notice">{message}</p>}
        {error && <p className="error">{error}</p>}
      </form>
    </section>
  );
}

function BookingsSection() {
  const { t, locale } = useI18n();
  const [items, setItems] = useState<Booking[]>([]);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    api
      .get<Paginated<Booking>>('/bookings?limit=50')
      .then((res) => setItems(res.items))
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function act(id: string, action: 'complete' | 'cancel') {
    setError('');
    try {
      await api.patch(`/bookings/${id}/${action}`);
      load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <section>
      <h2>{t('provider.bookings')}</h2>
      {items.length === 0 && <p className="muted">{t('provider.noBookings')}</p>}
      {items.map((b) => {
        const started = new Date(b.startsAt).getTime() <= Date.now();
        return (
          <div key={b.id} className="card">
            <div className="row">
              <div>
                <strong>{b.serviceTitle}</strong>
                <div className="muted">
                  {b.customerName} · {formatWhen(b.startsAt, undefined, locale)} · {money(b.priceCents, b.currency, locale)}
                </div>
              </div>
              <span className={`badge ${b.status}`}>{t(`status.${b.status}` as MessageKey)}</span>
            </div>
            <div className="row" style={{ justifyContent: 'flex-start', marginTop: 8 }}>
              {b.status === 'CONFIRMED' && started && <button onClick={() => void act(b.id, 'complete')}>{t('provider.complete')}</button>}
              {(b.status === 'PENDING' || b.status === 'CONFIRMED') && (
                <button className="secondary" onClick={() => void act(b.id, 'cancel')}>
                  {t('provider.cancelRefund')}
                </button>
              )}
            </div>
          </div>
        );
      })}
      {error && <p className="error">{error}</p>}
    </section>
  );
}
