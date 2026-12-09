// Seed a demo project through the HTTP API: node scripts/seed.mjs [baseUrl]
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = process.argv[2] ?? 'http://localhost:3000';
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

function client() {
  let cookie = '';
  return async function call(url, { json, form, method } = {}) {
    const response = await fetch(BASE + url, {
      method: method ?? (json || form ? 'POST' : 'GET'),
      headers: { ...(cookie ? { cookie } : {}), ...(json ? { 'content-type': 'application/json' } : {}) },
      body: json ? JSON.stringify(json) : form,
    });
    const set = response.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`${url}: ${data.error ?? response.status}`);
    return data;
  };
}

async function file(name, type) {
  return new Blob([await readFile(path.join(dir, name))], { type });
}

async function video(name, frameCount) {
  const form = new FormData();
  form.set('file', await file(`${name}.mp4`, 'video/mp4'), `${name}.mp4`);
  form.set('thumb', await file(`${name}.jpg`, 'image/jpeg'), 'thumb.jpg');
  form.set('frameCount', String(frameCount));
  form.set('width', '1280');
  form.set('height', '720');
  return form;
}

// Wait for the server (the first request in dev mode can take a while to compile).
for (let i = 0; ; i++) {
  try { const r = await fetch(BASE + '/'); if (r.ok) break; } catch { /* not up yet */ }
  if (i > 90) { console.error('서버에 연결하지 못했습니다: ' + BASE); process.exit(1); }
  await new Promise((resolve) => setTimeout(resolve, 2000));
}

const owner = client();
const lead = client();
const ownerEmail = 'animator@demo.local';
const leadEmail = 'lead@demo.local';
const password = 'demo1234';

async function signup(call, email, name) {
  try { await call('/api/auth/signup', { json: { email, name, password } }); }
  catch { await call('/api/auth/login', { json: { email, password } }); }
}

await signup(owner, ownerEmail, '애니메이터');
await signup(lead, leadEmail, '리드 리뷰어');

const project = await owner('/api/projects', { json: { name: '액션 RPG 전투 모션' } });
const battle = await owner(`/api/projects/${project.id}/folders`, { json: { name: '전투' } });
const basic = await owner(`/api/projects/${project.id}/folders`, { json: { name: '기본 동작' } });
await owner(`/api/projects/${project.id}/members`, { json: { email: leadEmail, canUpload: false } });
const dash = await owner(`/api/projects/${project.id}/works`, { json: { name: '돌진 공격', folderId: battle.id } });
const idle = await owner(`/api/projects/${project.id}/works`, { json: { name: '대기 루프', folderId: basic.id } });

// V1
const v1 = await owner(`/api/works/${dash.id}/versions`, { form: await video('dash-v1', 101) });
const windup = 'm_windup0001';
const charge = 'm_charge0001';
await owner(`/api/versions/${v1.id}/segments`, { method: 'PUT', json: { segments: [
  { motionId: windup, name: '돌리기', start: 0, end: 50, color: 0, memo: '' },
  { motionId: charge, name: '돌진', start: 51, end: 100, color: 1, memo: '' },
] } });
await owner(`/api/versions/${v1.id}`, { method: 'PATCH', json: { publish: true } });

// References on the dash motion
const pose = new FormData();
pose.set('file', await file('pose-ref.png', 'image/png'), 'pose-ref.png');
pose.set('title', '돌진 예비 동작 포즈');
pose.set('motionId', charge);
await owner(`/api/works/${dash.id}/refs`, { form: pose });
const link = new FormData();
link.set('url', 'https://en.wikipedia.org/wiki/Twelve_basic_principles_of_animation');
link.set('title', '애니메이션 12원칙');
await owner(`/api/works/${dash.id}/refs`, { form: link });

// Reviewer feedback on V1
const primaryV1 = (await lead(`/api/works/${dash.id}`)).versions[0].views[0].id;
const note = await lead(`/api/versions/${v1.id}/feedback`, { json: { text: '돌진 시작이 조금 늦어요. 몸이 뒤로 빠지는 타이밍을 몇 프레임 앞당겨 주세요.', frame: 57, motionId: charge, viewId: primaryV1,
  strokes: [{ color: '#ff4d4f', width: 5, points: [[0.12, 0.62], [0.16, 0.55], [0.22, 0.5], [0.3, 0.48], [0.38, 0.5]] }, { color: '#ff4d4f', width: 5, points: [[0.34, 0.45], [0.38, 0.5], [0.33, 0.54]] }] } });
await lead(`/api/versions/${v1.id}/feedback`, { json: { text: '준비 동작의 무게감은 좋습니다. 이대로 가 주세요.', frame: null, motionId: windup, viewId: primaryV1 } });
await lead(`/api/versions/${v1.id}/feedback`, { json: { text: '착지 직전 머리가 너무 앞서 나가요. 몸통이 먼저 끌고 가게.', frame: 82, motionId: charge, viewId: primaryV1,
  strokes: [{ color: '#ffd43b', width: 4, points: [[0.62, 0.4], [0.66, 0.38], [0.7, 0.4], [0.72, 0.45]] }] } });
await owner(`/api/versions/${v1.id}/feedback`, { json: { text: '네, V2에서 43f로 당겨 볼게요.', parentId: note.id } });
await lead(`/api/versions/${v1.id}`, { method: 'PATCH', json: { status: 'changes_requested' } });

// V2 with a side camera
const v2 = await owner(`/api/works/${dash.id}/versions`, { form: await video('dash-v2', 101) });
await owner(`/api/versions/${v2.id}/segments`, { method: 'PUT', json: { segments: [
  { motionId: windup, name: '돌리기', start: 0, end: 42, color: 0, memo: '돌리기를 8프레임 줄였습니다.' },
  { motionId: charge, name: '돌진', start: 43, end: 100, color: 1, memo: '돌진 시작을 51f에서 43f로 앞당겼습니다. 착지 자세는 아직 손보는 중입니다.' },
] } });
const side = await video('dash-v2-side', 101);
side.set('name', '측면');
side.set('offset', '0');
await owner(`/api/versions/${v2.id}/views`, { form: side });
await owner(`/api/versions/${v2.id}`, { method: 'PATCH', json: { publish: true } });
await lead(`/api/feedback/${note.id}`, { method: 'PATCH', json: { done: true, versionId: v2.id } });
const primaryV2 = (await lead(`/api/works/${dash.id}`)).versions[1].views[0].id;
await lead(`/api/versions/${v2.id}/feedback`, { json: { text: '타이밍 훨씬 좋아졌어요! 이 프레임 팔 라인만 정리해 주세요.', frame: 66, motionId: charge, viewId: primaryV2,
  strokes: [{ color: '#4dabf7', width: 4, points: [[0.42, 0.52], [0.46, 0.49], [0.5, 0.48], [0.55, 0.49]] }] } });

// Idle loop
const i1 = await owner(`/api/works/${idle.id}/versions`, { form: await video('idle-v1', 60) });
await owner(`/api/versions/${i1.id}/segments`, { method: 'PUT', json: { segments: [{ motionId: 'm_idleloop01', name: '숨쉬기', start: 0, end: 59, color: 3, memo: '' }] } });
await owner(`/api/versions/${i1.id}`, { method: 'PATCH', json: { publish: true } });
await owner(`/api/versions/${i1.id}`, { method: 'PATCH', json: { status: 'approved' } });

const share = await owner(`/api/projects/${project.id}/shares`, { json: { title: '감독님 1차 리뷰', workIds: [dash.id, idle.id] } });

console.log(`Seeded.
  애니메이터: ${ownerEmail} / ${password}
  리드 리뷰어: ${leadEmail} / ${password}
  프로젝트: ${BASE}/p/${project.id}
  리뷰 화면: ${BASE}/p/${project.id}/w/${dash.id}
  공유 링크: ${BASE}/s/${share.token}`);
