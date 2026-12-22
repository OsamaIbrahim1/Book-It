'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';

export default function RegisterPage() {
  const { register } = useAuth();
  const router = useRouter();
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isProvider, setIsProvider] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await register({ name, email, password, role: isProvider ? 'PROVIDER' : 'CUSTOMER' });
      router.push(isProvider ? '/provider' : '/');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card auth-card">
      <h1>{t('register.title')}</h1>
      <span className="muted">{t('register.subtitle')}</span>
      <form className="stack" onSubmit={submit}>
        <label>
          {t('register.name')}
          <input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} />
        </label>
        <label>
          {t('register.email')}
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required dir="ltr" />
        </label>
        <label>
          {t('register.password')}
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} dir="ltr" />
        </label>
        <label className="check">
          <input type="checkbox" checked={isProvider} onChange={(e) => setIsProvider(e.target.checked)} />
          {t('register.provider')}
        </label>
        {error && <p className="error">{error}</p>}
        <button disabled={busy}>{busy ? t('register.busy') : t('register.submit')}</button>
        <span className="muted">
          {t('register.have')} <Link href="/login">{t('register.loginLink')}</Link>
        </span>
      </form>
    </div>
  );
}
