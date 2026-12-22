'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { useAuth } from '@/lib/auth';
import { useI18n } from '@/lib/i18n';

export default function LoginPage() {
  const { login } = useAuth();
  const router = useRouter();
  const { t } = useI18n();
  const [email, setEmail] = useState('customer@bookit.dev');
  const [password, setPassword] = useState('Passw0rd!');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await login(email, password);
      router.push('/');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card auth-card">
      <h1>{t('login.title')}</h1>
      <span className="muted">{t('login.subtitle')}</span>
      <form className="stack" onSubmit={submit}>
        <label>
          {t('login.email')}
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required dir="ltr" />
        </label>
        <label>
          {t('login.password')}
          <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required dir="ltr" />
        </label>
        {error && <p className="error">{error}</p>}
        <button disabled={busy}>{busy ? t('login.busy') : t('login.submit')}</button>
        <span className="muted">
          {t('login.noAccount')} <Link href="/register">{t('login.signupLink')}</Link>
        </span>
      </form>
    </div>
  );
}
