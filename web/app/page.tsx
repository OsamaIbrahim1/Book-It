'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api, money } from '@/lib/api';
import { useI18n } from '@/lib/i18n';
import type { Paginated, Service } from '@/lib/types';

export default function HomePage() {
  const { t, locale } = useI18n();
  const [q, setQ] = useState('');
  const [city, setCity] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<Paginated<Service> | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    // Small delay so typing does not fire a request on every keystroke.
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ page: String(page), limit: '12' });
      if (q.trim()) params.set('q', q.trim());
      if (city.trim()) params.set('city', city.trim());
      api
        .get<Paginated<Service>>(`/services?${params}`)
        .then((res) => {
          setData(res);
          setError('');
        })
        .catch((e: Error) => setError(e.message));
    }, 250);
    return () => clearTimeout(timer);
  }, [q, city, page]);

  const pages = data ? Math.ceil(data.total / data.limit) : 1;

  return (
    <>
      <section className="hero">
        <h1>{t('home.title')}</h1>
        <p>{t('home.subtitle')}</p>
        <div className="searchbar">
          <input
            placeholder={t('home.search')}
            aria-label={t('home.search')}
            value={q}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(1);
            }}
          />
          <input
            placeholder={t('home.city')}
            aria-label={t('home.city')}
            value={city}
            onChange={(e) => {
              setCity(e.target.value);
              setPage(1);
            }}
          />
        </div>
      </section>

      {error && <p className="error">{error}</p>}
      {!data && !error && <p className="muted">{t('common.loading')}</p>}
      {data && data.items.length === 0 && <p className="muted">{t('home.none')}</p>}

      <div className="grid">
        {data?.items.map((s) => (
          <Link key={s.id} href={`/services/${s.id}`} className="card">
            <div className="service-head">
              <span className="avatar" aria-hidden="true">
                {s.provider.name.trim().charAt(0).toUpperCase()}
              </span>
              <div>
                <strong>{s.title}</strong>
                <div className="muted">
                  {s.provider.name}
                  {s.provider.city ? `, ${s.provider.city}` : ''}
                </div>
              </div>
            </div>
            <div className="service-meta">
              <span className="price">{money(s.priceCents, s.currency, locale)}</span>
              <span className="chip">{t('common.min', { n: s.durationMin })}</span>
            </div>
          </Link>
        ))}
      </div>

      {data && data.total > data.limit && (
        <div className="pager">
          <button className="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            {t('home.prev')}
          </button>
          <span className="muted">{t('home.page', { page: data.page, total: pages })}</span>
          <button className="secondary" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            {t('home.next')}
          </button>
        </div>
      )}
    </>
  );
}
