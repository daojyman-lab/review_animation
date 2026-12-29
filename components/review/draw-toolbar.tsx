'use client';

import { useState, type ReactNode } from 'react';
import type { StrokeTool } from '@/lib/types';
import * as I from '../icons';

export const SKETCH_COLORS = ['#ff4d4f', '#ffd43b', '#51cf66', '#4dabf7', '#ffffff', '#111111'];

const TOOLS: { id: StrokeTool; label: string; icon: ReactNode }[] = [
  { id: 'pen', label: '펜 (D)', icon: <I.Pen size={15} /> },
  { id: 'line', label: '직선', icon: <I.Line size={15} /> },
  { id: 'arrow', label: '화살표', icon: <I.Arrow size={15} /> },
  { id: 'rect', label: '사각형', icon: <I.Square size={15} /> },
  { id: 'ellipse', label: '원', icon: <I.Circle size={15} /> },
];

type EyeDropperCtor = new () => { open: () => Promise<{ sRGBHex: string }> };

type Props = {
  canDraw: boolean;
  drawing: boolean;
  tool: StrokeTool;
  onTool: (tool: StrokeTool) => void;
  color: string;
  onColor: (color: string) => void;
  brush: number;
  onBrush: (size: number) => void;
  opacity: number;
  onOpacity: (opacity: number) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
  /** Controls on the right side (screen layout, compare). */
  right?: ReactNode;
  handle?: ReactNode;
  bottom?: boolean;
};

/** Top toolbar of the review screen: sketch tools, brush size and opacity, colors, undo/redo. */
export function DrawToolbar({ canDraw, drawing, tool, onTool, color, onColor, brush, onBrush, opacity, onOpacity, canUndo, canRedo, onUndo, onRedo, onClear, right, handle, bottom }: Props) {
  const [picking, setPicking] = useState(false);
  const eyeDropper = typeof window !== 'undefined' ? (window as unknown as { EyeDropper?: EyeDropperCtor }).EyeDropper : undefined;

  async function pickFromScreen() {
    if (!eyeDropper) return;
    setPicking(true);
    try {
      const result = await new eyeDropper().open();
      if (/^#[0-9a-f]{6}$/i.test(result.sRGBHex)) onColor(result.sRGBHex);
    } catch { /* cancelled */ }
    setPicking(false);
  }

  return <div className={`tool-bar${drawing ? ' drawing' : ''}${bottom ? ' bottom' : ''}`}>
    {handle}
    {canDraw && <div className="ink-tools">
      <div className="tool-group" role="toolbar" aria-label="스케치 도구">
        {TOOLS.map((item) => <button key={item.id} className={`tool-btn${drawing && tool === item.id ? ' active' : ''}`} title={item.label} aria-pressed={drawing && tool === item.id}
          onClick={() => onTool(item.id)}>{item.icon}</button>)}
      </div>
      <div className="tool-sep" />
      <label className="tool-slider" title="브러시 크기">
        <span className="brush-dot" style={{ width: Math.min(18, 3 + brush / 2), height: Math.min(18, 3 + brush / 2), background: color, opacity }} />
        <input type="range" min={1} max={40} step={1} value={brush} onChange={(event) => onBrush(Number(event.target.value))} aria-label="브러시 크기" />
        <span className="tool-value">{brush}</span>
      </label>
      <label className="tool-slider" title="불투명도">
        <span className="tool-label">불투명도</span>
        <input type="range" min={10} max={100} step={5} value={Math.round(opacity * 100)} onChange={(event) => onOpacity(Number(event.target.value) / 100)} aria-label="불투명도" />
        <span className="tool-value">{Math.round(opacity * 100)}%</span>
      </label>
      <div className="tool-sep" />
      <div className="tool-group">
        {SKETCH_COLORS.map((value) => <button key={value} className={`swatch${color.toLowerCase() === value ? ' active' : ''}`} style={{ background: value }} onClick={() => onColor(value)} aria-label={`색 ${value}`} title={value} />)}
        <label className={`swatch custom${SKETCH_COLORS.includes(color.toLowerCase()) ? '' : ' active'}`} title="다른 색 고르기" style={{ background: SKETCH_COLORS.includes(color.toLowerCase()) ? undefined : color }}>
          <input type="color" value={color} onChange={(event) => onColor(event.target.value)} aria-label="다른 색 고르기" />
        </label>
        {eyeDropper && <button className={`tool-btn${picking ? ' active' : ''}`} onClick={() => void pickFromScreen()} title="스포이드: 화면에서 색 찍기"><I.Eyedropper size={15} /></button>}
      </div>
      <div className="tool-sep" />
      <div className="tool-group">
        <button className="tool-btn" onClick={onUndo} disabled={!canUndo} title="되돌리기 (Ctrl+Z)"><I.Undo size={15} /></button>
        <button className="tool-btn" onClick={onRedo} disabled={!canRedo} title="다시 실행 (Ctrl+Shift+Z)"><I.Redo size={15} /></button>
        <button className="tool-btn" onClick={onClear} disabled={!canUndo} title="이 프레임에서 내가 그린 스케치 지우기"><I.Eraser size={15} /></button>
      </div>
    </div>}
    <span className="spacer" />
    {right}
  </div>;
}

// ----- split-screen layouts -----

export type LayoutId = '1' | '2h' | '2v' | '3c' | '3l' | '3r' | '3t' | '3b' | '4';

/** CSS grid areas for each layout; pane letters a–d, a is the main (sketchable) pane. */
export const LAYOUTS: { id: LayoutId; label: string; panes: number; areas: string; cols: string; rows: string }[] = [
  { id: '1', label: '한 화면', panes: 1, areas: '"a"', cols: '1fr', rows: '1fr' },
  { id: '2h', label: '좌우 2분할', panes: 2, areas: '"a b"', cols: '1fr 1fr', rows: '1fr' },
  { id: '2v', label: '위아래 2분할', panes: 2, areas: '"a" "b"', cols: '1fr', rows: '1fr 1fr' },
  { id: '3c', label: '세로 3분할', panes: 3, areas: '"a b c"', cols: '1fr 1fr 1fr', rows: '1fr' },
  { id: '3l', label: '왼쪽 크게 + 오른쪽 2개', panes: 3, areas: '"a b" "a c"', cols: '2fr 1fr', rows: '1fr 1fr' },
  { id: '3r', label: '왼쪽 2개 + 오른쪽 크게', panes: 3, areas: '"b a" "c a"', cols: '1fr 2fr', rows: '1fr 1fr' },
  { id: '3t', label: '위 크게 + 아래 2개', panes: 3, areas: '"a a" "b c"', cols: '1fr 1fr', rows: '2fr 1fr' },
  { id: '3b', label: '위 2개 + 아래 크게', panes: 3, areas: '"b c" "a a"', cols: '1fr 1fr', rows: '1fr 2fr' },
  { id: '4', label: '4분할', panes: 4, areas: '"a b" "c d"', cols: '1fr 1fr', rows: '1fr 1fr' },
];

export const layoutOf = (id: LayoutId) => LAYOUTS.find((item) => item.id === id) ?? LAYOUTS[0];

/** Small preview of a layout drawn with the same grid. */
export function LayoutIcon({ id, size = 26 }: { id: LayoutId; size?: number }) {
  const layout = layoutOf(id);
  return <span className="layout-icon" style={{ width: size, height: size * 0.75, gridTemplateAreas: layout.areas, gridTemplateColumns: layout.cols, gridTemplateRows: layout.rows }}>
    {['a', 'b', 'c', 'd'].slice(0, layout.panes).map((area) => <i key={area} style={{ gridArea: area }} className={area === 'a' ? 'main' : ''} />)}
  </span>;
}

export function LayoutPicker({ value, onChange, refsOnly, onRefs, open, onOpen }: {
  value: LayoutId; onChange: (id: LayoutId) => void; open: boolean; onOpen: (open: boolean) => void;
  /** The screen currently shows only references. */
  refsOnly: boolean;
  /** Split the screen into references only; missing when the work has none. */
  onRefs?: (id: LayoutId) => void;
}) {
  return <div className="rel" onClick={(event) => event.stopPropagation()}>
    <button className={`btn sm${value !== '1' ? ' active' : ''}`} onClick={() => onOpen(!open)} title="화면 분할 (A/B 비교)">
      <LayoutIcon id={value} size={18} />{refsOnly ? '레퍼런스 비교' : '화면 분할'}<I.ChevronDown size={12} />
    </button>
    {open && <div className="menu layout-menu" style={{ right: 0, top: 36 }}>
      <div className="layout-menu-title">화면 분할 레이아웃</div>
      <div className="layout-grid">
        {LAYOUTS.map((item) => <button key={item.id} className={`layout-option${!refsOnly && item.id === value ? ' active' : ''}`} title={item.label} onClick={() => { onChange(item.id); onOpen(false); }}>
          <LayoutIcon id={item.id} />
        </button>)}
      </div>
      <div className="layout-menu-title">레퍼런스끼리만 비교</div>
      <div className="layout-grid">
        {LAYOUTS.filter((item) => item.panes > 1).map((item) => <button key={item.id} disabled={!onRefs} className={`layout-option refs${refsOnly && item.id === value ? ' active' : ''}`}
          title={onRefs ? '레퍼런스만 · ' + item.label : '먼저 레퍼런스를 추가하세요'} aria-label={'레퍼런스만 ' + item.label} onClick={() => { onRefs?.(item.id); onOpen(false); }}>
          <LayoutIcon id={item.id} />
        </button>)}
      </div>
      <span className="hint">각 화면 왼쪽 위에서 버전과 카메라 시점을 고를 수 있어요. 재생과 프레임 이동은 모든 화면이 함께 움직입니다.</span>
    </div>}
  </div>;
}
