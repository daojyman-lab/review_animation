'use client';

import { useEffect, useState } from 'react';
import type { ProjectOverview } from '@/lib/projects';
import type { IntegrationView } from '@/lib/sync/settings';
import { api, timeAgo } from '../api';
import { Modal, useAction, useToast } from '../ui';
import * as I from '../icons';

type SyncResult = { added: number; skipped: number; error: string | null };
type Channel = { guildId: string; guild: string; id: string; name: string };
type Review = { project: string; id: number; name: string };

const AUTO = '__auto__';

export function IntegrationsDialog({ data, onClose, reload }: { data: ProjectOverview; onClose: () => void; reload: () => Promise<void> }) {
  const projectId = data.project.id;
  const [view, setView] = useState<IntegrationView | null>(null);
  const act = useAction();
  const toast = useToast();
  const base = `/api/projects/${projectId}/integrations`;

  useEffect(() => { void act(() => api<IntegrationView>(base)).then((result) => result && setView(result)); }, [act, base]);

  function report(result: SyncResult | undefined, prefix = '') {
    if (!result) return;
    if (result.error) toast(`${prefix}${result.error}`, true);
    else toast(`${prefix}새 피드백 ${result.added}개를 가져왔습니다.`);
  }

  async function syncAll() {
    const result = await act(() => api<{ results: SyncResult[]; view: IntegrationView }>(`${base}/sync`, { method: 'POST' }));
    if (!result) return;
    setView(result.view);
    const added = result.results.reduce((sum, item) => sum + item.added, 0);
    const failed = result.results.find((item) => item.error);
    if (failed) toast(failed.error!, true); else toast(`새 피드백 ${added}개를 가져왔습니다.`);
    await reload();
  }

  if (!view) return <Modal title="외부 피드백 가져오기" onClose={onClose} wide><span className="hint">불러오는 중…</span></Modal>;

  return <Modal title="외부 피드백 가져오기" onClose={onClose} wide
    footer={<><span className="hint">서버가 켜져 있는 동안 {view.intervalSec >= 60 ? `${Math.round(view.intervalSec / 60)}분` : `${view.intervalSec}초`}마다 새 피드백을 자동으로 가져옵니다.</span><span className="spacer" />
      <button className="btn" disabled={!view.links.some((link) => link.source === 'discord')} onClick={() => void syncAll()}><I.Loop size={13} />지금 가져오기</button></>}>
    <p className="hint" style={{ margin: 0 }}>디스코드와 싱크스케치에 남긴 피드백을 이 프로젝트의 작업으로 가져옵니다. 가져오기만 하고, 이 앱의 피드백을 바깥으로 보내지는 않습니다.</p>

    <DiscordSection view={view} base={base} setView={setView} />

    <LinksSection data={data} view={view} setView={setView} report={report} reload={reload} />

    <SyncSketchSection />
  </Modal>;
}

function DiscordSection({ view, base, setView }: { view: IntegrationView; base: string; setView: (view: IntegrationView) => void }) {
  const [token, setToken] = useState('');
  const act = useAction();
  async function save() {
    const saved = await act(() => api<IntegrationView>(base, { method: 'PATCH', json: { discordToken: token } }));
    if (!saved) return;
    setToken('');
    const tested = await act(() => api<IntegrationView>(`${base}/test-discord`, { method: 'POST' }), '봇을 확인했습니다.');
    setView(tested ?? saved);
  }
  return <section className="sync-section">
    <div className="row"><span className="sync-badge discord">디스코드</span><b>봇 연결</b><span className="spacer" />
      {view.discord.hasToken && <span className="hint">{view.discord.bot ? `${view.discord.bot.name} 봇 연결됨` : '토큰 저장됨'}</span>}</div>
    <div className="row">
      <input className="input" type="password" autoComplete="off" placeholder={view.discord.hasToken ? '새 토큰으로 바꾸려면 붙여넣기' : '봇 토큰 붙여넣기'} value={token} onChange={(event) => setToken(event.target.value)} />
      <button className="btn primary" disabled={!token.trim()} onClick={() => void save()}>저장</button>
      {view.discord.hasToken && <button className="btn ghost" title="토큰 지우기" onClick={async () => { const next = await act(() => api<IntegrationView>(base, { method: 'PATCH', json: { discordToken: '' } }), '토큰을 지웠습니다.'); if (next) setView(next); }}>지우기</button>}
    </div>
    {view.discord.bot
      ? <div className="row"><a className="btn sm" href={view.discord.bot.inviteUrl} target="_blank" rel="noreferrer"><I.External size={12} />봇을 디스코드 서버에 초대</a>
        <span className="hint">초대한 뒤 아래에서 채널을 고르세요.</span></div>
      : <details className="hint"><summary>봇 토큰은 어디서 받나요?</summary>
        <ol className="steps">
          <li><a href="https://discord.com/developers/applications" target="_blank" rel="noreferrer">디스코드 개발자 포털</a>에서 New Application을 눌러 앱을 만듭니다.</li>
          <li>왼쪽 Bot 메뉴에서 Reset Token을 눌러 토큰을 복사하고, 같은 화면의 Message Content Intent를 켭니다.</li>
          <li>토큰을 위 칸에 붙여넣고 저장하면 초대 버튼이 나타납니다.</li>
        </ol></details>}
    <span className="hint">토큰은 이 컴퓨터의 data 폴더에만 저장되고 GitHub에는 올라가지 않습니다.</span>
  </section>;
}

function LinksSection({ data, view, setView, report, reload }: { data: ProjectOverview; view: IntegrationView; setView: (view: IntegrationView) => void;
  report: (result: SyncResult | undefined, prefix?: string) => void; reload: () => Promise<void> }) {
  const act = useAction();
  const projectId = data.project.id;
  const [channels, setChannels] = useState<Channel[] | null>(null);
  const [channelId, setChannelId] = useState('');
  const [workId, setWorkId] = useState(AUTO);
  const [history, setHistory] = useState(50);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!view.discord.hasToken) return;
    void api<{ channels: Channel[] }>(`/api/projects/${projectId}/integrations/discord-channels`).then((result) => setChannels(result.channels)).catch(() => setChannels([]));
  }, [projectId, view.discord.hasToken, view.discord.bot]);

  async function add() {
    setBusy(true);
    const channel = channels?.find((item) => item.id === channelId);
    const result = await act(() => api<{ result: SyncResult; view: IntegrationView }>(`/api/projects/${projectId}/sync-links`, { method: 'POST',
      json: { source: 'discord', externalId: channelId, label: channel ? `${channel.guild} #${channel.name}` : undefined, workId: workId === AUTO ? null : workId, history } }));
    setBusy(false);
    if (!result) return;
    setView(result.view);
    setChannelId('');
    report(result.result, '연결했습니다. ');
    await reload();
  }

  const workOptions = <>{data.works.map((work) => <option key={work.id} value={work.id}>{work.name}</option>)}</>;
  return <section className="sync-section">
    <b>연결된 곳</b>
    {view.links.length === 0 && <span className="hint">아직 연결한 곳이 없습니다.</span>}
    {view.links.map((link) => <div key={link.id} className="sync-link">
      <span className={`sync-badge ${link.source}`}>{link.source === 'discord' ? '디스코드' : '싱크스케치'}</span>
      <div style={{ display: 'grid', gap: 2, minWidth: 0, flex: 1 }}>
        <b className="ellipsis">{link.label}</b>
        <span className="hint">{link.lastSyncAt ? `${timeAgo(link.lastSyncAt)} ${link.source === 'discord' ? '확인' : '가져옴'}` : '아직 가져오기 전'} · 지금까지 {link.imported}개
          {link.lastError && <span style={{ color: 'var(--warn)' }}> · {link.lastError}</span>}</span>
      </div>
      {link.source === 'syncsketch' && <span className="hint">→ {link.workName ?? '삭제된 작업'}{link.versionNumber ? ` · V${link.versionNumber}` : ''}</span>}
      {link.source === 'discord' && <select className="select sm" value={link.workId ?? AUTO} title="피드백을 붙일 작업" onChange={async (event) => {
        const next = await act(() => api<IntegrationView>(`/api/sync-links/${link.id}`, { method: 'PATCH', json: { workId: event.target.value === AUTO ? null : event.target.value } }), '작업을 바꿨습니다.');
        if (next) setView(next);
      }}>
        {link.source === 'discord' && <option value={AUTO}>메시지 속 작업 이름으로 자동 분류</option>}
        {workOptions}
      </select>}
      {link.source === 'discord' && <button className="btn ghost icon sm" title="지금 가져오기" onClick={async () => {
        const result = await act(() => api<{ result: SyncResult; view: IntegrationView }>(`/api/sync-links/${link.id}`, { method: 'POST' }));
        if (result) { setView(result.view); report(result.result); await reload(); }
      }}><I.Loop size={13} /></button>}
      <button className="btn ghost icon sm" title="연결 지우기 (가져온 피드백은 남습니다)" onClick={async () => {
        if (!confirm('이 연결을 끊을까요? 이미 가져온 피드백은 그대로 남습니다.')) return;
        const next = await act(() => api<IntegrationView>(`/api/sync-links/${link.id}`, { method: 'DELETE' }), '연결을 끊었습니다.');
        if (next) setView(next);
      }}><I.Trash size={13} /></button>
    </div>)}

    {view.discord.hasToken && <div className="sync-add">
      <b style={{ fontSize: 12.5 }}>디스코드 채널 추가</b>
      <div className="row">
        <select className="select" value={channelId} onChange={(event) => setChannelId(event.target.value)} style={{ flex: 1 }}>
          <option value="">{channels === null ? '채널 불러오는 중…' : channels.length ? '채널 고르기' : '보이는 채널이 없습니다. 봇을 서버에 초대했는지 확인하세요.'}</option>
          {channels?.map((channel) => <option key={channel.id} value={channel.id}>{channel.guild} · #{channel.name}</option>)}
        </select>
        <select className="select" value={workId} onChange={(event) => setWorkId(event.target.value)} style={{ flex: 1 }}>
          <option value={AUTO}>메시지 속 작업 이름으로 자동 분류</option>
          {workOptions}
        </select>
      </div>
      <div className="row">
        <select className="select sm" value={history} onChange={(event) => setHistory(Number(event.target.value))}>
          <option value={0}>지금부터 올라오는 메시지만</option>
          <option value={50}>최근 메시지 50개도 함께</option>
          <option value={100}>최근 메시지 100개도 함께</option>
        </select>
        <span className="spacer" />
        <button className="btn primary" disabled={!channelId || busy} onClick={() => void add()}>{busy ? '연결 중…' : '연결'}</button>
      </div>
      <span className="hint">메시지에 “V2 32f 팔이 늦어요”처럼 버전과 프레임을 쓰면 그 버전·프레임에 붙습니다. 버전이 없으면 최신 버전, 프레임이 없으면 작업 전체 피드백이 됩니다.
        {workId === AUTO && ' 자동 분류는 메시지에 작업 이름이 들어 있어야 하며, 이름이 없는 메시지는 건너뜁니다.'} 디스코드 답장은 답글로 붙습니다.</span>
    </div>}
  </section>;
}

function SyncSketchSection() {
  return <section className="sync-section">
    <div className="row"><span className="sync-badge syncsketch">싱크스케치</span><b>버튼 한 번으로 가져오기</b></div>
    <span className="hint">싱크스케치 API는 엔터프라이즈 플랜 전용이라, 로그인된 싱크스케치 화면에서 북마크 버튼을 눌러 지금 연 영상의 코멘트·답글·스케치를 가져옵니다.
      같은 영상에서 다시 누르면 새 노트만 더해집니다.</span>
    <div className="row"><a className="btn sm" href="/import/syncsketch" target="_blank" rel="noreferrer"><I.External size={12} />버튼 설치 방법 보기</a></div>
  </section>;
}
