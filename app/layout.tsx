import type { Metadata, Viewport } from 'next';
import { ToastProvider } from '@/components/ui';
import './globals.css';
import './mobile.css';
import './workspace.css';

export const viewport: Viewport = { width: 'device-width', initialScale: 1, interactiveWidget: 'resizes-content', themeColor: '#111318' };

export const metadata: Metadata = { title: '프레임 리뷰', description: '애니메이션 버전과 프레임 피드백을 함께 검토하는 리뷰 도구' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="ko">
    <head>
      {/* eslint-disable-next-line @next/next/no-page-custom-font */}
      {process.env.NEXT_PUBLIC_FR_DESKTOP !== '1' && <link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css" />}
    </head>
    <body><ToastProvider>{children}</ToastProvider></body>
  </html>;
}
