'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { api } from '../api';
import { Avatar } from '../ui';
import { Film } from '../icons';

export function TopBar({ user, children }: { user: { name: string; email: string }; children?: ReactNode }) {
  return <header className="app-top">
    <Link href="/projects" className="brand"><span className="brand-mark"><Film size={14} /></span>프레임 리뷰</Link>
    {children}
    <span className="spacer" />
    <span className="muted" style={{ fontSize: 13 }}>{user.name}</span>
    <Avatar name={user.name} />
    <button className="btn ghost sm" onClick={async () => { await api('/api/auth/logout', { method: 'POST' }); window.location.href = '/'; }}>로그아웃</button>
  </header>;
}
