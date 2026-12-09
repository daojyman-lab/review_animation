/**
 * The "프레임 리뷰로 보내기" bookmark. It runs on the user's own logged-in SyncSketch page,
 * reads the open item's notes with the same requests the SyncSketch player makes, opens this
 * app's import page and hands the notes over with postMessage. Nothing is sent anywhere else.
 */
export function syncSketchBookmarklet(appOrigin: string): string {
  const code = `(async()=>{const A=${JSON.stringify(appOrigin)};
if(!/(^|\\.)syncsketch\\.com$/.test(location.hostname)){alert('싱크스케치 리뷰 화면에서 눌러 주세요.');return}
const m=location.hash.match(/#\\/(\\d+)(?:\\/(\\d+))?/);if(!m){alert('리뷰에서 가져올 영상을 연 다음 눌러 주세요.');return}
const w=window.open(A+'/import/syncsketch','frame_review_import');if(!w){alert('팝업이 막혔습니다. 이 사이트의 팝업을 허용한 뒤 다시 눌러 주세요.');return}
try{const res=performance.getEntriesByType('resource').map(e=>e.name).join(' ');const rid=(res.match(/[?&]review_id=(\\d+)/)||[])[1];
if(!rid){w.close();alert('싱크스케치 페이지를 새로고침(F5)한 뒤 다시 눌러 주세요.');return}
const acc='&access_id='+rid+'&access_type=review&review_id='+rid;
const j=async u=>{const r=await fetch(u,{credentials:'include'});if(!r.ok)throw Error('HTTP '+r.status);return r.json()};
const it=((await j('/api/v1/item/?id='+m[1]+'&fields=id,name,width,height,totalFrames,fps,url,extension,thumbnail_url,thumb_large&active=true&limit=1'+acc)).objects||[])[0]||{id:+m[1]};
const notes=(await j('/api/v1/frame/?item__id='+m[1]+(m[2]?'&revision__id='+m[2]:'')+'&active=true&limit=3000'+acc)).objects||[];
const v=document.querySelector('video');
const p={type:'frame-review-import',source:'syncsketch',reviewId:rid,url:location.href,
reviewName:(document.title.split(' -> ')[0]||'').trim(),
item:{id:it.id,name:it.name,width:it.width,height:it.height,frames:it.totalFrames,fps:it.fps,
video:[it.url,v&&v.currentSrc].filter(u=>typeof u==='string'&&/^https:/.test(u)),thumb:it.thumb_large||it.thumbnail_url||null},
canvas:v&&v.videoWidth?{width:v.videoWidth,height:v.videoHeight}:null,
notes:notes.map(n=>({id:n.id,type:n.type,frame:n.frame,text:n.text,created:n.created,parentId:n.parent_id||null,
author:(n.creator&&(n.creator.full_name||n.creator.username))||'',
sketch:n.data&&n.data.imageUrl&&n.data.boundingBox?{url:n.data.imageUrl,box:n.data.boundingBox}:null}))};
addEventListener('message',e=>{if(e.origin===A&&e.data==='frame-review-ready')w.postMessage(p,A)});
w.postMessage(p,A)}catch(e){alert('싱크스케치 노트를 읽지 못했습니다: '+e.message)}})()`;
  return 'javascript:' + encodeURIComponent(code.replace(/\n/g, ''));
}
