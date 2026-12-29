'use client';

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { STATUS_LABEL, type ReviewStatus } from '@/lib/types';
import { avatarColor } from './api';
import { X } from './icons';

export function Modal({ title, onClose, children, footer, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className={`modal${wide ? ' wide' : ''}`} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined}>
      <div className="modal-head"><h2>{title}</h2><span className="spacer" /><button className="btn ghost icon sm" onClick={onClose} aria-label="닫기"><X /></button></div>
      <div className="modal-body">{children}</div>
      {footer && <div className="modal-foot">{footer}</div>}
    </div>
  </div>;
}

export function Avatar({ name, size = 28 }: { name: string; size?: number }) {
  return <span className="avatar" style={{ background: avatarColor(name), width: size, height: size, fontSize: size * 0.42 }}>{name.slice(0, 1).toUpperCase()}</span>;
}

export function StatusPill({ status, published = true }: { status: ReviewStatus; published?: boolean }) {
  if (!published) return <span className="pill draft">초안</span>;
  return <span className={`pill ${status}`}>{STATUS_LABEL[status]}</span>;
}

export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (value: boolean) => void; label?: string }) {
  return <button type="button" role="switch" aria-checked={checked} aria-label={label} className="toggle" onClick={() => onChange(!checked)} />;
}

type ToastState = { text: string; error?: boolean } | null;
const ToastContext = createContext<(text: string, error?: boolean) => void>(() => undefined);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastState>(null);
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.error ? 4200 : 2400);
    return () => clearTimeout(timer);
  }, [toast]);
  const show = useCallback((text: string, error?: boolean) => setToast({ text, error }), []);
  return <ToastContext.Provider value={show}>{children}{toast && <div className={`toast${toast.error ? ' error' : ''}`} role={toast.error ? 'alert' : 'status'}>{toast.text}</div>}</ToastContext.Provider>;
}

export const useToast = () => useContext(ToastContext);

/** Run an async action and surface its error as a toast. */
export function useAction() {
  const toast = useToast();
  return useCallback(async <T,>(fn: () => Promise<T>, success?: string): Promise<T | undefined> => {
    try {
      const result = await fn();
      if (success) toast(success);
      return result;
    } catch (error) {
      toast(error instanceof Error ? error.message : '요청을 처리하지 못했습니다.', true);
      return undefined;
    }
  }, [toast]);
}
