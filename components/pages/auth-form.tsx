'use client';

import { useState } from 'react';
import { api } from '../api';
import { Chat, Columns, Film, Link as LinkIcon } from '../icons';

export function AuthForm({ next }: { next: string }) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 20000);
      try {
        await api(`/api/auth/${mode}`, { method: 'POST', json: { email, name, password }, signal: controller.signal });
      } catch (cause) {
        throw controller.signal.aborted ? new Error('서버가 응답하지 않습니다. 서버 창이 켜져 있는지, 주소가 맞는지 확인해 주세요.') : cause;
      } finally { clearTimeout(timer); }
      // Make sure the browser actually kept the login before moving on.
      const me = await api<{ user: { name: string } | null }>('/api/auth/me', { cache: 'no-store' });
      if (!me.user) throw new Error('브라우저가 로그인 정보를 저장하지 못했습니다. 쿠키 차단을 끄거나, 다른 브라우저(Chrome·Edge)로 같은 주소를 열어 주세요.');
      window.location.href = next;
    } catch (cause) {
      setError((cause as Error).message);
      setBusy(false);
    }
  }

  return <main className="auth">
    <section className="auth-hero">
      <div className="brand"><span className="brand-mark"><Film size={14} /></span>프레임 리뷰</div>
      <div>
        <h1>버전과 프레임을<br />한 타임라인에서 리뷰하세요</h1>
        <p>애니메이터가 버전을 올리면 리뷰어가 프레임과 동작 구간에 바로 피드백을 남깁니다. 동작의 시작 프레임이 바뀌어도 같은 구간을 버전별로 이어서 봅니다.</p>
        <div className="hero-features">
          <div><i><Film size={15} /></i><span><b>프레임 단위 재생</b>30fps 원본을 한 장씩 넘기고 구간만 반복 재생</span></div>
          <div><i><Columns size={15} /></i><span><b>버전 비교</b>V1·V2를 나란히 열고 같은 동작의 첫 프레임부터 동시에 재생</span></div>
          <div><i><Chat size={15} /></i><span><b>코멘트와 스케치</b>미해결 피드백은 다음 버전의 같은 구간에 할 일로 이어짐</span></div>
          <div><i><LinkIcon size={15} /></i><span><b>외부 공유</b>로그인 없이 여는 리뷰 링크, 공개 범위는 프로젝트에서 관리</span></div>
        </div>
      </div>
      <span className="hint">{process.env.NEXT_PUBLIC_FR_DESKTOP === '1'
        ? '공유 링크를 받으셨나요? 위쪽의 공유 주소 열기를 누르세요.'
        : 'PC 브라우저(Chrome · Edge · Safari 최신 버전)에 맞춰져 있습니다.'}</span>
    </section>
    <section className="auth-form-wrap">
      <form className="auth-card" onSubmit={submit}>
        <h2>{mode === 'login' ? '다시 오신 걸 환영해요' : '계정 만들기'}</h2>
        <div className="tabs" role="tablist">
          <button type="button" role="tab" aria-selected={mode === 'login'} onClick={() => setMode('login')}>로그인</button>
          <button type="button" role="tab" aria-selected={mode === 'signup'} onClick={() => setMode('signup')}>가입</button>
        </div>
        <label className="field"><span>이메일</span><input className="input" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>
        {mode === 'signup' && <label className="field"><span>이름</span><input className="input" required maxLength={40} value={name} onChange={(event) => setName(event.target.value)} placeholder="피드백에 표시될 이름" /></label>}
        <label className="field"><span>비밀번호</span><input className="input" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} required minLength={mode === 'signup' ? 8 : 1}
          value={password} onChange={(event) => setPassword(event.target.value)} placeholder={mode === 'signup' ? '8자 이상' : ''} /></label>
        {error && <div className="error-text">{error}</div>}
        <button className="btn primary lg" disabled={busy}>{busy ? '잠시만요…' : mode === 'login' ? '로그인' : '가입하고 시작하기'}</button>
        {mode === 'signup' && <span className="hint">초대받은 이메일로 가입하면 초대받은 프로젝트가 대시보드에 바로 표시됩니다.</span>}
      </form>
    </section>
  </main>;
}
