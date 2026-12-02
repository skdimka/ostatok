import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { ApiError } from '../api/client';
import { useAuth } from '../api/hooks';

export function AuthPage() {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { login, register } = useAuth();
  const navigate = useNavigate();
  const mutation = mode === 'login' ? login : register;
  const error = mutation.error instanceof ApiError ? mutation.error : null;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    mutation.mutate({ email, password }, { onSuccess: () => navigate('/') });
  };

  return (
    <form className="screen" onSubmit={submit}>
      <div className="grow">
        <div className="center" style={{ padding: '40px 0 24px' }}>
          <div className="mascot" style={{ margin: '0 auto 12px' }}>
            🦔
          </div>
          <h1 style={{ margin: 0, fontSize: 30, fontWeight: 900 }}>Остаток</h1>
          <p className="muted" style={{ margin: '6px 0 0' }}>
            сколько не хватает до зарплаты — одним числом
          </p>
        </div>
        <label className="field">
          <span>Email</span>
          <input
            className="input"
            type="email"
            autoComplete="email"
            inputMode="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
          {error?.field('email') && <p className="error">{error.field('email')}</p>}
        </label>
        <label className="field">
          <span>Пароль</span>
          <input
            className="input"
            type="password"
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            minLength={mode === 'register' ? 8 : undefined}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          {error?.field('password') && <p className="error">{error.field('password')}</p>}
        </label>
        {error && !error.body.issues && <p className="error">{error.message}</p>}
      </div>
      <button className="btn" disabled={mutation.isPending}>
        {mode === 'login' ? 'Войти' : 'Создать аккаунт'}
      </button>
      <button
        type="button"
        className="link"
        onClick={() => {
          mutation.reset();
          setMode(mode === 'login' ? 'register' : 'login');
        }}
      >
        {mode === 'login' ? 'Нет аккаунта? Зарегистрироваться' : 'Уже есть аккаунт? Войти'}
      </button>
    </form>
  );
}
