'use client';

import { useLayoutEffect, useState, type ReactNode } from 'react';
import type { Reference, Version } from '@/lib/types';
import { Image, X } from '../icons';
import { readLocal, writeLocal } from './reference-preferences';
import { REFERENCE_DRAG, RefPane } from './references';
import { isSlot, type Box, type Slot } from './workspace-layout';

// Layouts are reused across works. A viewer's content belongs to this work and user only.
type Choices = Partial<Record<Slot, string>>;
export function useSlotChoices(scope: string, slots: { id: Slot }[]) {
  const key = 'fr_viewers_v1:' + scope;
  const [choices, setChoices] = useState<Choices>({});
  useLayoutEffect(() => {
    const next: Choices = {};
    try {
      for (const [id, value] of Object.entries(JSON.parse(readLocal(key) ?? '{}'))) {
        if (isSlot(id) && typeof value === 'string') next[id] = value;
      }
    } catch { /* Ignore malformed preferences. */ }
    setChoices(next);
  }, [key]);

  function choose(slot: Slot, ref: string) {
    const next: Choices = {};
    for (const { id } of slots) {
      const value = id === slot ? ref : choices[id];
      if (value) next[id] = value;
    }
    setChoices(next);
    writeLocal(key, JSON.stringify(next));
  }
  return { choices, choose };
}

type Props = {
  id: Slot; box: Box; number: number; handle: ReactNode; references: Reference[]; versions: Version[];
  selected?: string; token: string | null; dragged?: Reference | null;
  onSelect: (value: string) => void; onClose: () => void;
  onDuration: (id: string, seconds: number) => void;
};

export function ReferenceSlot({ id, box, number, handle, references, versions, selected, token,
  dragged, onSelect, onClose, onDuration }: Props) {
  const [over, setOver] = useState(false);
  const item = references.find(ref => ref.id === selected);
  const label = '레퍼런스 패널 ' + number;
  return <section className="reference-slot" aria-label={label} data-panel={id} style={box}>
    <div className="slot-head">
      {handle}
      <span className="slot-number" title={label}><Image size={14} />{number}</span>
      <select className="select sm" aria-label={label + ' 선택'} title={item?.title ?? '레퍼런스 선택'}
        value={item?.id ?? ''} onChange={event => onSelect(event.target.value)}>
        <option value="">{item ? '패널 비우기' : '레퍼런스 선택'}</option>
        {references.map(ref => {
          const version = versions.find(v => v.id === ref.versionId);
          const segment = version?.segments.find(s => s.motionId === ref.motionId);
          const scope = [version ? 'V' + version.number : '공통', ref.frame != null ? ref.frame + 'f' : segment?.name].filter(Boolean);
          return <option key={ref.id} value={ref.id}>{ref.title} · {scope.join(' / ')}</option>;
        })}
      </select>
      {handle && <button type="button" className="btn ghost icon sm" title="패널 닫기" aria-label={label + ' 닫기'}
        onClick={onClose}><X size={15} /></button>}
    </div>
    {item ? <RefPane item={item} token={token} label={null} solo autoFocus={false} sync={null} onDuration={onDuration} />
      : <div className="slot-empty">
        <Image size={26} />
        <strong>빈 패널</strong>
        <span>위에서 선택하거나 레퍼런스를 끌어 놓으세요.</span>
      </div>}
    {dragged && <div key={dragged.id} className={'slot-drop' + (over ? ' over' : '')}
      onDragOver={event => {
        if (!event.dataTransfer.types.includes(REFERENCE_DRAG)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={event => {
        event.preventDefault();
        setOver(false);
        if (event.dataTransfer.getData(REFERENCE_DRAG) === dragged.id) onSelect(dragged.id);
      }}>
      <strong>{item ? '레퍼런스 교체' : '이 패널에 놓기'}</strong>
      <span>{dragged.title}</span>
    </div>}
  </section>;
}
