'use client';

import Link from 'next/link';
import { Activity, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from 'react';
import { FPS, STATUS_LABEL, type Feedback, type Reference, type ReviewStatus, type Segment, type Stroke, type StrokeTool, type Version, type View, type WorkPayload } from '@/lib/types';
import { api, avatarColor, withShare } from '../api';
import { Modal, StatusPill, useAction, useToast } from '../ui';
import * as I from '../icons';
import { usePlayer } from './frame-player';
import { Timeline, type Marker } from './timeline';
import { useWorkspace } from './use-workspace';
import { ReferenceSlot, useSlotChoices } from './reference-slot';
import type { Tab } from './workspace-layout';
import { Viewport } from './viewport';
import { alignedFrame, fitRange, limitFrame, referenceBounds, type CompareCuts, type CompareTrack, type FrameRange } from './compare-ranges';
import { CompareRangesPanel } from './compare-ranges-panel';
import { ReferenceMonitor } from './reference-monitor';
import { cleanRefsView, clipId, clipView, REF_SLOTS, resizePanes, setPane, type RefsPlayback, type RefsView } from './reference-compare';
import { ReferenceCompare } from './reference-compare-view';
import { copyPose, pastedPose } from './pose-clipboard';
import { clipSeconds } from './reference-playback';
import { CameraPicker } from './camera-picker';
import { useFrameSketches } from './use-frame-sketches';
import { feedbackAt, feedbackRange } from './feedback-range';
import { FeedbackPanel, type FeedbackInput } from './feedback-panel';
import { SegmentsPanel } from './segments-panel';
import { moveId, RefCard, RefPane, ReferenceDropTargets, ReferencesPanel, useDragReorder, type RefPatch } from './references';
import { readLocal, writeLocal, useReferenceDock, readReferenceScreen, rememberReferenceScreen } from './reference-preferences';
import { AddViewDialog, NewVersionDialog } from './upload-dialogs';

import { TrajectoryPanel, MaxImportDialog, type TrajectoryEdit } from './trajectory-panel';
import { layersForView, paintTrajectory, PATH_COLORS, type PathRange } from './trajectory';
import { useLive, type LivePane, type LiveState } from './live';
import { DrawToolbar, LayoutPicker, SKETCH_COLORS, layoutOf, type LayoutId } from './draw-toolbar';
import { addSegmentAt, copySegments, type CopyMode, defaultFeedbackFilters, defaultReferenceFilters, feedbackInSegment, filterFeedback, motionKeys, segmentAt, segmentForMotion, splitSegments } from './logic';

const viewUploadFailed = (names: string[]) => `초안은 만들었지만 ${names.join(', ')} 시점을 올리지 못했습니다. ⋯ 메뉴에서 다시 추가해 주세요.`;
const HUD_KEY = 'fr_hud';
const FOLLOW_KEY = 'fr_follow_feedback';
const SIDE_KEY = 'fr_review_side_collapsed';
const isoDate = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const SPEEDS = [0.1, 0.25, 0.5, 1, 1.5, 2];
const GUEST_KEY = 'fr_guest_name';

type Props = {
  workId: string;
  shareToken?: string | null;
  back: { href: string; label: string } | null;
  headerExtra?: ReactNode;
};

/** A split-screen pane: a version/camera view, or a reference when `refId` is set. */
type PaneSel = LivePane;
/** When a pane is removed from a split layout, fall back to this one. */
const FEWER: Record<number, LayoutId> = { 1: '1', 2: '2h', 3: '3l' };

export function ReviewApp({ workId, shareToken = null, back, headerExtra }: Props) {
  const toast = useToast();
  const [compact, setCompact] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [panelPosition, setPanelPosition] = useState<'right' | 'bottom' | 'mobile'>('right');
  const portrait = panelPosition === 'bottom';
  const canFold = panelPosition !== 'mobile';
  const [folded, setFolded] = useState(false);
  const sideCollapsed = canFold && folded;
  function foldSide(value: boolean) {
    setFolded(value);
    writeLocal(SIDE_KEY, value ? '1' : '0');
  }
  const review = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 1100px)');
    const right = window.matchMedia('(min-width: 560px) and (orientation: landscape)');
    const bottom = window.matchMedia('(min-width: 680px) and (orientation: portrait)');
    const updateSide = () => setPanelPosition(bottom.matches ? 'bottom' : right.matches ? 'right' : 'mobile');
    const update = () => { setCompact(media.matches); setExpanded(false); };
    setFolded(readLocal(SIDE_KEY) === '1');
    updateSide();
    update();
    media.addEventListener('change', update);
    right.addEventListener('change', updateSide);
    bottom.addEventListener('change', updateSide);
    return () => {
      media.removeEventListener('change', update);
      right.removeEventListener('change', updateSide);
      bottom.removeEventListener('change', updateSide);
    };
  }, []);
  const act = useAction();
  const [data, setData] = useState<WorkPayload | null>(null);
  // The iOS keyboard resizes the visual viewport even when 100dvh stays unchanged.
  const loaded = !!data;
  useEffect(() => {
    const viewport = window.visualViewport;
    const element = review.current;
    if (!compact || !viewport || !element) return;
    const resize = () => {
      const keyboard = viewport.scale === 1 && window.innerHeight - viewport.height > 100;
      element.style.setProperty('--review-height', keyboard ? viewport.height + 'px' : '100dvh');
      element.style.setProperty('--review-top', keyboard ? viewport.offsetTop + 'px' : '0px');
    };
    resize();
    viewport.addEventListener('resize', resize);
    viewport.addEventListener('scroll', resize);
    return () => {
      viewport.removeEventListener('resize', resize);
      viewport.removeEventListener('scroll', resize);
    };
  }, [compact, loaded]);
  const [loadError, setLoadError] = useState('');
  const [versionId, setVersionId] = useState<string | null>(null);
  const [viewId, setViewId] = useState<string | null>(null);
  const sources = useRef(new Map<string, string>());
  const [compare, setCompare] = useState<PaneSel | null>(null);
  const [monitor, setMonitor] = useState<{ item: Reference; slot: number } | null>(null);
  const [dragRefId, setDragRefId] = useState<string | null>(null);
  const [viewerId, setViewerId] = useState<string | null>(null);
  /** Set while a reference fills the main pane of a split. The work screen stays underneath, paused. */
  const [refsView, setRefsView] = useState<RefsView | null>(null);
  const [refsRemote, setRefsRemote] = useState<RefsPlayback | null>(null);
  const refsPlayback = useRef<RefsPlayback>({ frame: 0, playing: false, rate: 1, loop: true });
  const refsKeys = useRef<((event: KeyboardEvent) => void) | null>(null);
  const [cuts, setCuts] = useState<CompareCuts | null>(null);
  const [durations, setDurations] = useState<Record<string, number>>({});
  const reportDuration = useCallback((id: string, seconds: number) => {
    if (Number.isFinite(seconds) && seconds > 0) setDurations((prev) => prev[id] === seconds ? prev : { ...prev, [id]: seconds });
  }, []);
  const [selectedMotion, setSelectedMotion] = useState<string | null>(null);
  // Each group shows its most recently selected tab, including after a merge.
  const [recent, setRecent] = useState<Tab[]>(['feedback']);
  const tab = recent[0];
  function setActiveTab(next: Tab) {
    setRecent(current => current[0] === next ? current : [next, ...current.filter(id => id !== next)]);
  }
  function setTab(next: Tab) {
    setActiveTab(next);
    if (sideCollapsed) foldSide(false);
  }
  const [loop, setLoop] = useState(true);
  const [hud, setHudState] = useState(true);
  useEffect(() => { if (readLocal(HUD_KEY) === '0') setHudState(false); }, []);
  const setHud = (next: (value: boolean) => boolean) => setHudState((value) => { const result = next(value); writeLocal(HUD_KEY, result ? '1' : '0'); return result; });
  const [muted, setMuted] = useState(true);
  const [drawing, setDrawing] = useState(false);
  const [color, setColor] = useState(SKETCH_COLORS[0]);
  const [brush, setBrush] = useState(4);
  const [opacity, setOpacity] = useState(1);
  const [tool, setTool] = useState<StrokeTool>('pen');
  const [rangeDraft, setRangeDraft] = useState<{ viewId: string; text: string } | null>(null);
  const [layout, setLayout] = useState<LayoutId>('1');
  const [extra, setExtra] = useState<PaneSel[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  /** Feedback panel follows the playhead: frames with feedback open the feedback tab and scroll to their notes. */
  const [follow, setFollowState] = useState(true);
  useEffect(() => { if (readLocal(FOLLOW_KEY) === '0') setFollowState(false); }, []);
  const setFollow = (value: boolean) => { setFollowState(value); writeLocal(FOLLOW_KEY, value ? '1' : '0'); };
  const [feedbackFilters, setFeedbackFilters] = useState(defaultFeedbackFilters);
  const [referenceFilters, setReferenceFilters] = useState(defaultReferenceFilters);
  const [editSegments, setEditSegments] = useState<Segment[] | null>(null);
  const [savingSegments, setSavingSegments] = useState(false);
  const [dialog, setDialog] = useState<'version' | 'view' | 'help' | 'guest' | 'maxImport' | null>(null);
  const [hiddenPaths, setHiddenPaths] = useState<Set<string>>(new Set());
  const [pathRange, setPathRange] = useState<PathRange>('all');
  const [ghost, setGhost] = useState(true);
  const [pathEdit, setPathEdit] = useState<TrajectoryEdit | null>(null);
  const [advance, setAdvance] = useState(1);
  const [savingPath, setSavingPath] = useState(false);
  const [menu, setMenu] = useState<'more' | 'status' | 'compare' | 'live' | 'layout' | 'version' | null>(null);
  const [guestName, setGuestName] = useState<string | null>(null);
  const [frameField, setFrameField] = useState<string | null>(null);
  const guestRetry = useRef<null | ((name: string | null) => Promise<void>)>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const initial = useRef<{ v?: number; s?: string; f?: number; view?: string } | null>(null);
  const group = useRef(false);
  const main = usePlayer();
  const side = usePlayer();
  const third = usePlayer();
  const fourth = usePlayer();
  const live = useLive(workId, shareToken, { onState: (state) => applyRemote(state), onChanged: () => void load() });
  const liveRef = useRef(live);
  liveRef.current = live;
  const autoJoin = useRef(false);
  /** Touching the controls during a watch-together session hands control to this person, so everyone follows them. */
  const userMove = () => {
    showWork();
    takeLive();
  };
  /** Bring the work video back after viewing or comparing references. */
  const showWork = () => {
    setViewerId(null);
    if (!refsView) return;
    // Only the main pane changes back. The others keep what they show.
    const panes = refsView.ids.slice(1).map(paneFromId);
    setRefsView(null);
    setCompare(panes[0]);
    setExtra(panes.slice(1));
    setLayout(refsView.layout);
  };
  const paneFromId = (id: string | null): PaneSel => {
    const viewKey = id && clipView(id);
    const owner = viewKey ? data?.versions.find((v) => v.views.some((item) => item.id === viewKey)) : null;
    if (owner) return { versionId: owner.id, viewId: viewKey! };
    return id && !viewKey ? { versionId: '', viewId: null, refId: id, refSync: true } : { versionId: version?.id ?? '', viewId: view?.id ?? null };
  };
  const takeLive = () => {
    if (liveRef.current.following) liveRef.current.take();
  };

  // ----- data -----
  const savedRevision = useRef(0);
  const load = useCallback(async (name: string | null = guestName) => {
    try {
      const url = withShare(`/api/works/${workId}${name ? `?guest=${encodeURIComponent(name)}` : ''}`, shareToken);
      const revision = savedRevision.current;
      const payload = await api<WorkPayload>(url);
      // If a save finished after this request started, its older response must not undo the stroke.
      const staleInk = revision !== savedRevision.current;
      setData((prev) => {
        if (!staleInk || !prev || prev.work.id !== payload.work.id || prev.preferenceScope !== payload.preferenceScope) return payload;
        const views = new Set(payload.versions.flatMap((v) => v.views.map((camera) => camera.id)));
        return { ...payload, sketches: [...payload.sketches.filter((s) => !s.mine), ...prev.sketches.filter((s) => s.mine && views.has(s.viewId))] };
      });
      return payload;
    } catch (error) {
      setLoadError((error as Error).message);
      return null;
    }
  }, [workId, shareToken, guestName]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    autoJoin.current = params.get('live') === '1';
    initial.current = { v: Number(params.get('v')) || undefined, s: params.get('s') ?? undefined, f: params.has('f') ? Number(params.get('f')) : undefined, view: params.get('view') ?? undefined };
    const stored = shareToken ? readLocal(GUEST_KEY) : null;
    setGuestName(stored);
    void load(stored);
  }, [workId]);

  // Pick the initial version once data arrives.
  useEffect(() => {
    if (!data || versionId && data.versions.some((v) => v.id === versionId)) return;
    const link = initial.current;
    const saved = link && !autoJoin.current ? readReferenceScreen(data) : null;
    const direct = link?.v !== undefined || link?.s !== undefined || link?.f !== undefined;
    const wanted = direct ? data.versions.find((v) => v.number === link?.v) : saved?.version;
    const published = data.versions.filter((v) => v.published);
    const chosen = wanted ?? (data.permissions.member ? data.versions.at(-1) : published.at(-1)) ?? data.versions.at(-1);
    if (!chosen) return;
    setVersionId(chosen.id);
    if (link) {
      // A link always controls its own version, motion and frame, even when the URL omits a motion.
      const resume = saved?.version.id === chosen.id ? saved : null;
      const segment = segmentForMotion(chosen, direct ? link.s ?? null : resume?.motion ?? null);
      setSelectedMotion(segment?.motionId ?? null);
      main.player.frame = direct && Number.isFinite(link.f) ? link.f! : (!direct ? resume?.frame : undefined) ?? segment?.start ?? 0;
      const requested = chosen.views.find((camera) => camera.id === link.view);
      setViewId(requested?.id ?? resume?.viewId ?? null);
      if (resume && !requested) {
        if (resume.refsTab) setActiveTab('refs');
        if (resume.panes.length) {
          setCompare(resume.panes[0]);
          setExtra(resume.panes.slice(1));
          setLayout(resume.layout);
        }
        // A link to another frame is about the work video, so it opens on top of a saved reference screen.
        if (resume.refsView && (!direct || link.f === resume.frame)) setRefsView(resume.refsView);
      }
    }
    initial.current = null;
  }, [data, versionId, main.player]);

  const version = data?.versions.find((v) => v.id === versionId) ?? null;
  const reviewVersions = useMemo(() => {
    const versions = data?.versions ?? [];
    return editSegments ? versions.map(v => v.id === versionId ? { ...v, segments: editSegments } : v) : versions;
  }, [data?.versions, versionId, editSegments]);
  const feedbackList = useMemo(() => filterFeedback(reviewVersions, data?.feedback ?? [], feedbackFilters),
    [reviewVersions, data?.feedback, feedbackFilters]);
  const versionFeedback = useMemo(() => feedbackList.groups.find(group => group.version.id === versionId)?.items ?? [], [feedbackList, versionId]);
  const view = version ? version.views.find((v) => v.id === viewId) ?? version.views.find((v) => v.primary) ?? version.views[0] : null;
  const segments = editSegments ?? version?.segments ?? [];
  const frameCount = version?.frameCount ?? 1;
  const timelineLength = view && !editSegments ? Math.max(frameCount, view.offset + view.frameCount) : frameCount;
  const previous = data && version ? [...data.versions].reverse().find((v) => v.number < version.number) : undefined;
  const selectedSegment = segments.find((segment) => segment.motionId === selectedMotion) ?? null;
  /** Resolve a split-screen pane choice to its version, camera view and the segment matching the selected motion. */
  const resolvePane = (sel: PaneSel | null | undefined) => {
    if (sel?.refId) return { version: null, view: null, segment: undefined, ref: data?.references.find((item) => item.id === sel.refId) ?? null, refSync: sel.refSync !== false };
    const paneVersion = sel && data ? data.versions.find((v) => v.id === sel.versionId) ?? null : null;
    const paneView = paneVersion ? paneVersion.views.find((v) => v.id === sel?.viewId)
      ?? paneVersion.views.find((v) => v.name === view?.name) ?? paneVersion.views.find((v) => v.primary) ?? paneVersion.views[0] : null;
    const paneSegment = paneVersion ? segmentForMotion(paneVersion, selectedMotion) ?? (selectedSegment ? paneVersion.segments.find((s) => selectedSegment.mergedFrom.includes(s.motionId)) : undefined) : undefined;
    return { version: paneVersion, view: paneView ?? null, segment: paneSegment, ref: null, refSync: false };
  };
  const comparePane = resolvePane(compare);
  const compareVersion = comparePane.version;
  const compareView = comparePane.view;
  const compareSegment = comparePane.segment;
  const compareRef = comparePane.ref;
  /** The screen is split: pane B shows another version/view or a reference. */
  const split = !!compareView || !!compareRef;
  const activeLayout = layoutOf(split ? (layout === '1' ? '2h' : layout) : '1');
  /** Panes C and D of 3- and 4-pane layouts. */
  const extraAll = split ? [third, fourth].slice(0, Math.max(0, activeLayout.panes - 2))
    .map((handle, index) => ({ handle, index, sel: extra[index], ...resolvePane(extra[index]) })) : [];
  const extraPanes = extraAll.filter((pane): pane is typeof pane & { version: Version; view: NonNullable<typeof pane.view> } => !!pane.version && !!pane.view);
  const extraRefPanes = extraAll.filter((pane): pane is typeof pane & { ref: Reference } => !!pane.ref);
  /** References currently filling a split pane; the dock leaves them out so they don't play twice. */
  const paneRefIds = new Set((refsView ? refsView.ids : [compareRef?.id, ...extraRefPanes.map((pane) => pane.ref.id)]).filter(Boolean));
  const frame = main.player.frame;
  const ink = useFrameSketches(data, setData, versionId, view?.id, frame, shareToken, savedRevision, live.notifyChanged);
  const rangeText = view && rangeDraft?.viewId === view.id ? rangeDraft.text : null;
  const rangeBounds = { start: view?.offset ?? 0, end: (view?.offset ?? 0) + (view?.frameCount ?? 1) - 1 };
  const commentRange = feedbackRange(rangeText, rangeBounds);
  function setRangeText(text: string | null) {
    setRangeDraft(text !== null && view ? { viewId: view.id, text } : null);
  }
  // A cut belongs to a pane and its source. Replacing a video never reuses another video's frames.
  const tracks: CompareTrack[] = [];
  let waitingForDuration = false;
  function addTrack(slot: string, pane: Pick<typeof comparePane, 'view' | 'version' | 'ref' | 'segment'>) {
    const camera = pane.view;
    const ref = pane.ref;
    if (camera && pane.version) {
      const key = slot + ':view:' + camera.id;
      const bounds = { start: camera.offset, end: camera.offset + camera.frameCount - 1 };
      tracks.push({ slot, key, name: 'V' + pane.version.number + ' · ' + camera.name, bounds, range: fitRange(bounds, cuts?.[key] ?? pane.segment) });
    } else if (ref && (ref.kind === 'video' || ref.kind === 'youtube')) {
      const key = slot + ':ref:' + ref.id;
      const bounds = referenceBounds(durations[ref.id], FPS);
      if (!bounds) { waitingForDuration = true; return; }
      const initial = { start: Math.floor((ref.start ?? 0) * FPS + 1e-3), end: referenceBounds(ref.end ?? 0, FPS)?.end ?? bounds.end };
      tracks.push({ slot, key, name: ref.title, bounds, range: fitRange(bounds, cuts?.[key] ?? initial) });
    }
  }
  if (split && view && version) {
    addTrack('A', { view, version, ref: null, segment: selectedSegment ?? undefined });
    addTrack('B', comparePane);
    for (const pane of extraAll) addTrack(pane.index === 0 ? 'C' : 'D', pane);
  }
  const cutFor = (slot: string) => cuts ? tracks.find((t) => t.slot === slot)?.range : undefined;
  const mainCut = cutFor('A');
  const playing = main.player.playing || (!mainCut && (side.player.playing || extraPanes.some((pane) => pane.handle.player.playing)));

  // ----- configure players every render (cheap, keeps them in sync with state) -----
  if (view) {
    main.player.frameCount = view.frameCount;
    main.player.offset = view.offset;
    main.player.range = mainCut ?? selectedSegment ?? { start: 0, end: timelineLength - 1 };
    main.player.loop = loop && (!!mainCut || (!compareView && !extraPanes.length));
  }
  if (compareView && compareVersion) {
    side.player.frameCount = compareView.frameCount;
    side.player.offset = compareView.offset;
    side.player.range = cutFor('B') ?? compareSegment ?? { start: 0, end: compareVersion.frameCount - 1 };
    side.player.loop = false;
  }
  for (const pane of extraPanes) {
    pane.handle.player.frameCount = pane.view.frameCount;
    pane.handle.player.offset = pane.view.offset;
    pane.handle.player.range = cutFor(pane.index === 0 ? 'C' : 'D') ?? pane.segment ?? { start: 0, end: pane.version.frameCount - 1 };
    pane.handle.player.loop = false;
  }

  // Grouped playback in compare mode: each side stops at its own segment end; loop restarts both together.
  useEffect(() => {
    if (mainCut || !followers.length) { group.current = false; return; }
    if (!group.current) return;
    if (!followers.some((p) => p.player.playing) && !main.player.playing) {
      if (loop) { main.player.play(); for (const p of followers) p.player.play(); }
      else group.current = false;
    }
  });

  /** Map a main-pane frame onto another pane, lining up the same motion when a segment is selected. */
  const mapFor = (segment: Segment | undefined, slot?: string) => (target: number) => {
    const cut = slot && cutFor(slot);
    if (mainCut && cut) return alignedFrame(target, mainCut.start, cut);
    if (selectedSegment && segment) return Math.min(segment.end, segment.start + (target - selectedSegment.start));
    return target;
  };
  const mapToCompare = mapFor(compareSegment, 'B');
  /** Every pane that follows the main one in a split layout. */
  const followers = [...(compareView ? [{ player: side.player, map: mapToCompare }] : []), ...extraPanes.map((pane) => ({ player: pane.handle.player, map: mapFor(pane.segment, pane.index === 0 ? 'C' : 'D') }))];
  /** Synced reference videos follow the main playhead, restarting their loop at the selected motion's first frame. */
  function syncFor(slot: string, item: Reference, enabled: boolean) {
    const range = cutFor(slot);
    if (!range && (item.kind !== 'video' || !enabled)) return null;
    return { frame, base: mainCut?.start ?? selectedSegment?.start ?? 0, playing: main.player.playing, rate: main.player.rate, range };
  }

  // In block mode A owns the clock. Pause, looping and stepping all use the same mapping.
  const trackKey = mainCut ? JSON.stringify(tracks.map(({ key, range }) => [key, range])) : '';
  useEffect(() => {
    if (!mainCut) return;
    for (const { player, map } of followers) {
      if (!player.video || player.video.readyState < 1) continue;
      const target = map(main.player.frame);
      if (!main.player.playing || target === player.range.end) {
        if (player.playing || player.frame !== target) player.seek(target);
      } else if (!player.playing || Math.abs(player.frame - target) > 2 || (target === player.range.start && player.frame !== target)) {
        if (player.frame !== target) player.seek(target);
        player.play();
      }
    }
  }, [frame, playing, trackKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const seek = useCallback((target: number) => {
    const clamped = limitFrame(target, mainCut ?? { start: 0, end: timelineLength - 1 });
    userMove();
    group.current = false;
    main.player.seek(clamped);
    for (const p of followers) p.player.seek(p.map(clamped));
  }, [timelineLength, main.player, followers]);

  const togglePlay = useCallback(() => {
    userMove();
    if (drawing) setDrawing(false);
    if (mainCut && mainCut.start === mainCut.end) { main.player.seek(mainCut.start); return; }
    if (!mainCut && followers.length) {
      const all = [main.player, ...followers.map((p) => p.player)];
      if (all.some((p) => p.playing)) { group.current = false; for (const p of all) p.pause(); }
      else {
        // Start every pane from its own segment start so the same motion lines up.
        if (all.some((p) => p.frame >= p.playbackRange().end)) for (const p of all) p.seek(p.playbackRange().start);
        group.current = true; for (const p of all) p.play();
      }
    } else main.player.toggle();
  }, [followers, drawing, main.player]);

  const step = useCallback((delta: number) => seek(main.player.frame + delta), [seek, main.player]);

  const pauseAll = () => { group.current = false; main.player.pause(); for (const p of followers) p.player.pause(); };

  function changeCuts(next: CompareCuts | null, start: number) {
    userMove();
    pauseAll();
    setCuts(next);
    main.player.seek(start);
    if (!next) {
      if (compareView) side.player.seek(mapFor(compareSegment)(start));
      for (const pane of extraPanes) pane.handle.player.seek(mapFor(pane.segment)(start));
    }
  }

  function editCut(track: CompareTrack, next: FrameRange, previewEnd = false) {
    const master = track.slot === 'A' ? next : tracks[0].range;
    const target = previewEnd ? Math.min(master.end, master.start + next.end - next.start) : master.start;
    changeCuts({ ...cuts, [track.key]: next }, target);
  }

  // ----- sketch tools -----
  function chooseTool(next: StrokeTool) {
    if (pathEdit) { toast('궤적 찍기를 마친 뒤 스케치할 수 있습니다.', true); return; }
    showWork();
    if (drawing && tool === next) { setDrawing(false); return; }
    pauseAll();
    setTool(next);
    setDrawing(true);
    setTab('feedback');
  }

  // ----- split-screen layouts -----
  /** Version/view pairs to fill new panes with: previous version first, then other camera views, then other versions. */
  function paneCandidates(): PaneSel[] {
    if (!data || !version || !view) return [];
    const list: PaneSel[] = [];
    const push = (v: Version, viewIdOrNull: string | null) => { if (!list.some((item) => item.versionId === v.id && item.viewId === viewIdOrNull)) list.push({ versionId: v.id, viewId: viewIdOrNull }); };
    const others = [...data.versions].reverse().filter((v) => v.id !== version.id);
    const prev = others.find((v) => v.number < version.number) ?? others[0];
    if (prev) push(prev, prev.views.find((item) => item.name === view.name)?.id ?? null);
    for (const item of version.views) if (item.id !== view.id) push(version, item.id);
    for (const v of others) push(v, v.views.find((item) => item.name === view.name)?.id ?? null);
    for (const v of others) for (const item of v.views) push(v, item.id);
    return list;
  }
  function applyLayout(id: LayoutId) {
    const panes = layoutOf(id).panes;
    if (refsView && panes > 1) { takeLive(); setRefsView(resizePanes(refsView, id, panes)); return; }
    userMove();
    if (panes === 1) { setCompare(null); setExtra([]); setLayout('1'); return; }
    if (editSegments) { toast('구간 편집을 저장하거나 취소한 뒤 화면을 나눌 수 있습니다.', true); return; }
    const used: PaneSel[] = [];
    const candidates = paneCandidates();
    const take = (): PaneSel => {
      const next = candidates.find((item) => !used.some((u) => u.versionId === item.versionId && u.viewId === item.viewId && (u.refId ?? null) === (item.refId ?? null))) ?? { versionId: version!.id, viewId: view!.id };
      used.push(next);
      return next;
    };
    const b = compare ?? take();
    if (compare) used.push(compare);
    for (const sel of extra) used.push(sel);
    const nextExtra = [...extra.slice(0, panes - 2)];
    while (nextExtra.length < panes - 2) nextExtra.push(take());
    setCompare(b);
    setExtra(nextExtra);
    setLayout(id);
  }
  /** Put a reference in a pane, counted from A. On a single screen it opens beside the work video. */
  function placeReference(index: number, refId: string) {
    setDragRefId(null);
    if (!version || !view || !data?.references.some((item) => item.id === refId)) return;
    if (refsView) { takeLive(); setRefsView(setPane(refsView, index, refId)); return; }
    if (!split || index > 0) { assignPane(Math.max(0, index - 1), refId); return; }
    takeLive();
    pauseAll();
    setDrawing(false);
    setRefsRemote(null);
    const others = [comparePane, ...extraAll].map((pane) => pane.ref?.id ?? clipId((pane.view ?? view).id));
    setRefsView({ layout: activeLayout.id, ids: [refId, ...others], cuts: [refId, ...others].map(() => null) });
  }
  function closeRefsPane(index: number) {
    if (!refsView || index === 0) { userMove(); return; }
    takeLive();
    const keep = (_: unknown, i: number) => i !== index;
    if (refsView.ids.length > 2) {
      setRefsView({ layout: FEWER[refsView.ids.length - 1], ids: refsView.ids.filter(keep), cuts: refsView.cuts.filter(keep) });
      return;
    }
    // One pane left: the main reference stays on a single screen.
    setRefsView(null);
    setCompare(null);
    setViewerId(refsView.ids[0]);
  }
  function assignPane(index: number, refId: string) {
    if (editSegments) { toast('구간 편집을 저장하거나 취소한 뒤 비교할 수 있습니다.', true); return; }
    userMove();
    const next = { versionId: '', viewId: null, refId, refSync: true };
    if (!split && !refsView) {
      setCompare(next);
      setExtra([]);
      setLayout(window.matchMedia('(orientation: portrait)').matches ? '2v' : '2h');
    } else if (index === 0) setCompare(next);
    else setExtra((list) => list.map((sel, i) => i === index - 1 ? next : sel));
  }

  function closeExtraPane(index: number) {
    userMove();
    setExtra((list) => list.filter((_, i) => i !== index));
    setLayout(FEWER[activeLayout.panes - 1]);
  }
  // A reference can also be deleted by another reviewer. Keep the other panes in place.
  useEffect(() => {
    if (!data || !version || !view) return;
    const missing = (pane: PaneSel) => pane.refId && !data.references.some((ref) => ref.id === pane.refId);
    const fallback = { versionId: version.id, viewId: view.id };
    if (compare && missing(compare)) setCompare(fallback);
    if (extra.some(missing)) setExtra(extra.map((pane) => missing(pane) ? fallback : pane));
  }, [data, version, view, compare, extra]);

  // Leaving compare (any way) returns to a single screen.
  useEffect(() => { if (!compare) { setLayout('1'); setExtra([]); setCuts(null); } }, [compare]);

  // ----- URL sync -----
  useEffect(() => {
    if (!version || playing) return;
    const params = new URLSearchParams(window.location.search);
    params.set('v', String(version.number));
    if (params.has('view')) {
      if (view) params.set('view', view.id); else params.delete('view');
    }
    if (selectedMotion) params.set('s', selectedMotion); else params.delete('s');
    params.set('f', String(frame));
    window.history.replaceState(null, '', `${window.location.pathname}?${params}`);
  }, [version, view, selectedMotion, frame, playing]);

  // Save on navigation and pause, never on each playback frame or while following a presenter.
  const pausedFrame = playing ? null : frame;
  useEffect(() => {
    if (!data || !version || !view || live.following || editSegments) return;
    rememberReferenceScreen(data, {
      versionId: version.id, viewId: view.id, motion: selectedMotion, frame: pausedFrame ?? main.player.frame,
      refsTab: tab === 'refs', layout: activeLayout.id, panes: compare ? [compare, ...extra] : [], refsView,
    });
  }, [data, version, view, selectedMotion, pausedFrame, main.player, tab, activeLayout.id, compare, extra, refsView, live.following, editSegments]);

  // ----- watch together -----
  const remotePlayback = useRef<LiveState | null>(null);
  const hiddenWarned = useRef('');

  /** Mirror the presenter's screen. Playback is applied after the matching video has rendered and loaded. */
  function applyRemote(state: LiveState) {
    if (!data || !liveRef.current.following || editSegments) return;
    if (!data.versions.some((v) => v.id === state.versionId)) {
      if (hiddenWarned.current !== state.versionId) { hiddenWarned.current = state.versionId; toast('발표자가 보고 있는 버전은 이 화면에서 볼 수 없습니다.', true); }
      return;
    }
    const validPane = (sel: PaneSel) => sel.refId ? data.references.some((item) => item.id === sel.refId) : data.versions.some((v) => v.id === sel.versionId);
    const nextCompare = state.compare && validPane(state.compare) ? state.compare : null;
    if (state.versionId !== versionId) { setDrawing(false); setVersionId(state.versionId); }
    setViewId(state.viewId);
    setCompare((current) => JSON.stringify(current) === JSON.stringify(nextCompare) ? current : nextCompare);
    if (nextCompare) {
      if (state.layout && state.layout !== layout) setLayout(state.layout);
      const nextExtra = (state.extra ?? []).filter(validPane);
      if (JSON.stringify(nextExtra) !== JSON.stringify(extra)) setExtra(nextExtra);
    }
    const refsLayout = layoutOf(state.refs?.layout ?? '1');
    const nextRefs = cleanRefsView(state.refs, refsLayout.panes, (id) => data.references.some((item) => item.id === id)
      || data.versions.some((v) => v.views.some((item) => item.id === clipView(id))));
    setViewerId(null);
    setRefsView((current) => {
      const next = nextRefs && { layout: refsLayout.id, ...nextRefs };
      return JSON.stringify(current) === JSON.stringify(next) ? current : next;
    });
    setRefsRemote(nextRefs && state.refs ? { frame: state.refs.frame, playing: state.refs.playing, rate: state.refs.rate, loop: state.refs.loop } : null);
    const nextCuts = nextCompare && state.cuts ? state.cuts : null;
    if (JSON.stringify(nextCuts) !== JSON.stringify(cuts)) { pauseAll(); setCuts(nextCuts); }
    setSelectedMotion(state.motion);
    setLoop(state.loop);
    if (main.player.rate !== state.rate) { for (const p of [main, side, third, fourth]) p.player.setRate(state.rate); }
    remotePlayback.current = { ...state, compare: nextCompare, cuts: nextCuts };
    applyPlayback();
  }

  function applyPlayback() {
    const state = remotePlayback.current;
    if (!state || !version || !view || version.id !== state.versionId || view.id !== state.viewId) return;
    if (!!state.compare !== split || selectedMotion !== state.motion || JSON.stringify(state.cuts) !== JSON.stringify(cuts)) return;
    const ready = (video: HTMLVideoElement | null) => !!video && video.readyState >= 1;
    if (!ready(main.player.video) || followers.some((p) => !ready(p.player.video))) return;
    remotePlayback.current = null;
    if (state.playing) {
      if (!playing || Math.abs(main.player.frame - state.frame) > 8) {
        main.player.seek(state.frame);
        if (!mainCut) for (const p of followers) { p.player.seek(p.map(state.frame)); group.current = true; p.player.play(); }
        main.player.play();
      }
    } else {
      if (playing) { group.current = false; main.player.pause(); for (const p of followers) p.player.pause(); }
      if (main.player.frame !== state.frame) { main.player.seek(state.frame); for (const p of followers) p.player.seek(p.map(state.frame)); }
    }
  }
  useEffect(() => { applyPlayback(); });

  // Presenter: broadcast whenever what is on screen changes, plus a heartbeat while playing to correct drift.
  const snapshot = useRef<LiveState | null>(null);
  snapshot.current = version && view ? { versionId: version.id, viewId: view.id, compare, layout: compare ? activeLayout.id : '1', extra: compare ? extra : [], cuts: mainCut ? cuts : null, motion: selectedMotion, frame: main.player.frame, playing, rate: main.player.rate, loop,
    refs: refsView && { ...refsView, ...refsPlayback.current } } : null;
  const liveKey = live.isPresenter && snapshot.current ? JSON.stringify({ ...snapshot.current, frame: playing ? -1 : frame, refs: refsView }) : null;
  useEffect(() => { if (liveKey && snapshot.current) live.sendState(snapshot.current); }, [liveKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!live.isPresenter || !playing) return;
    const timer = setInterval(() => { if (snapshot.current) liveRef.current.sendState(snapshot.current); }, 1000);
    return () => clearInterval(timer);
  }, [live.isPresenter, playing]);

  function shareRefsPlayback(state: RefsPlayback) {
    refsPlayback.current = state;
    if (snapshot.current?.refs) live.sendState({ ...snapshot.current, refs: { ...snapshot.current.refs, ...state } });
  }

  // Everyone: share the sketch being drawn so others see it before it is posted.
  const draft = useRef<Stroke | null>(null);
  const inkShown = useRef(false);
  function shareInk() {
    if (!live.joined || !version || !view) return;
    const strokes = draft.current ? [draft.current] : [];
    if (!strokes.length && !inkShown.current) return;
    inkShown.current = strokes.length > 0;
    live.sendInk(strokes.length ? { versionId: version.id, viewId: view.id, frame, strokes } : null);
  }
  useEffect(() => { if (!live.joined) inkShown.current = false; else shareInk(); }, [frame, version?.id, view?.id, live.joined]); // eslint-disable-line react-hooks/exhaustive-deps

  function startLive(name: string | null = guestName) {
    setMenu(null);
    if (shareToken && !name) {
      setDialog('guest');
      guestRetry.current = async (entered) => { if (entered) live.join(entered); };
      return;
    }
    live.join(shareToken ? name : null);
  }
  useEffect(() => {
    if (!data || !autoJoin.current) return;
    autoJoin.current = false;
    startLive();
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  function copyLiveLink() {
    setMenu(null);
    const url = new URL(window.location.href);
    for (const key of ['v', 's', 'f', 'view']) url.searchParams.delete(key);
    url.searchParams.set('live', '1');
    const text = url.toString();
    const fallback = () => window.prompt('이 링크를 복사해 보내세요', text);
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(() => toast('참여 링크를 복사했습니다.'), fallback); else fallback();
  }

  // ----- navigation -----
  function openFeedback(item: Feedback) {
    if (!data) return;
    const target = data.versions.find((v) => v.id === item.versionId);
    if (!target) return;
    if (target.id !== version?.id && (editSegments || pathEdit) && !confirm('저장하지 않은 편집을 버리고 피드백이 작성된 버전으로 이동할까요?')) return;
    userMove();
    setActiveId(item.id);
    setTab('feedback');
    const camera = item.viewId ? target.views.find((v) => v.id === item.viewId)
      : item.source === 'syncsketch' ? target.views.find((v) => v.primary) : undefined;
    const anchorSegment = item.motionId ? segmentForMotion(target, item.motionId) : undefined;
    const targetFrame = item.frame ?? anchorSegment?.start ?? 0;
    // Whole-version feedback has no frame to jump to: stay where we are.
    if (item.frame === null && !item.motionId && target.id === version?.id) {
      if (camera) setViewId(camera.id);
      return;
    }
    if (target.id !== version?.id) {
      pauseAll();
      setEditSegments(null);
      setRangeDraft(null);
      setDrawing(false);
      setPathEdit(null);
      setCuts(null);
      setCompare(null);
      setVersionId(target.id);
      setViewId(camera?.id ?? null);
      main.player.frame = targetFrame;
      setSelectedMotion(item.frame === null ? anchorSegment?.motionId ?? null : null);
      return;
    }
    if (item.frame === null && item.motionId) setSelectedMotion(anchorSegment?.motionId ?? null);
    else if (selectedSegment && (targetFrame < selectedSegment.start || targetFrame > selectedSegment.end)) setSelectedMotion(null);
    if (camera && camera.id !== view?.id) {
      if (mainCut) { pauseAll(); setCuts(null); }
      setViewId(camera.id);
      main.player.frame = targetFrame;
      return;
    }
    if (mainCut && limitFrame(targetFrame, mainCut) !== targetFrame) changeCuts(null, targetFrame);
    else seek(targetFrame);
  }

  function switchVersion(id: string) {
    if (id === version?.id) return;
    userMove();
    if (editSegments && !confirm('저장하지 않은 구간 편집을 버릴까요?')) return;
    const target = data?.versions.find((v) => v.id === id);
    setEditSegments(null);
    setRangeDraft(null);
    setDrawing(false);
    setPathEdit(null);
    if (mainCut) { pauseAll(); setCuts(null); }
    if (compare?.versionId === id) setCompare(null);
    // Keep the same motion selected and jump to its start in the other version.
    const nextSegment = segmentForMotion(target, selectedMotion);
    setSelectedMotion(nextSegment?.motionId ?? null);
    main.player.pause();
    main.player.frame = nextSegment ? nextSegment.start : Math.min(main.player.frame, (target?.frameCount ?? 1) - 1);
    setViewId(target?.views.find((v) => v.name === view?.name)?.id ?? null);
    setVersionId(id);
  }

  function selectMotion(motionId: string | null) {
    userMove();
    setSelectedMotion(motionId);
    if (editSegments) { pauseAll(); return; }
    const segment = segments.find((s) => s.motionId === motionId);
    if (mainCut) {
      const next = { ...cuts };
      delete next[tracks[0].key];
      changeCuts(next, fitRange(tracks[0].bounds, segment).start);
    } else if (segment) {
      pauseAll();
      main.player.seek(segment.start);
      if (compareVersion) side.player.seek(segmentForMotion(compareVersion, motionId)?.start ?? segment.start);
      for (const pane of extraPanes) pane.handle.player.seek(segmentForMotion(pane.version, motionId)?.start ?? segment.start);
    }
  }

  // ----- feedback actions -----
  async function submitFeedback(input: FeedbackInput, nameOverride?: string): Promise<boolean> {
    if (!version || !view) return false;
    const guest = nameOverride ?? guestName;
    if (shareToken && !guest) {
      setDialog('guest');
      // Resolve once the guest has entered a name (or cancelled) so the composer clears only on success.
      return new Promise<boolean>((resolve) => {
        guestRetry.current = async (name: string | null) => resolve(name ? await submitFeedback(input, name) : false);
      });
    }
    const anchor = input.range?.start ?? frame;
    const here = segmentAt(segments, anchor);
    const targetId = input.parentId ? data?.feedback.find(item => item.id === input.parentId)?.versionId : version.id;
    if (!targetId) return false;
    const ok = await act(() => api(withShare(`/api/versions/${targetId}/feedback`, shareToken), { method: 'POST', json: input.parentId
      ? { text: input.text, parentId: input.parentId, guestName: guest }
      : input.scope === 'version'
        ? { text: input.text, frame: null, motionId: null, viewId: null, guestName: guest }
        : { text: input.text, frame: input.scope === 'motion' ? null : anchor, endFrame: input.range?.end,
            motionId: here?.motionId ?? null, viewId: view.id, guestName: guest } }));
    if (ok === undefined) return false;
    if (input.range) setRangeDraft(null);
    await load(guest ?? null); live.notifyChanged();
    return true;
  }

  async function toggleDone(item: Feedback) {
    await act(() => api(`/api/feedback/${item.id}`, { method: 'PATCH', json: { done: !item.done, versionId: version?.id } }));
    await load(); live.notifyChanged();
  }
  async function editFeedback(item: Feedback, text: string) {
    const result = await act(() => api(`/api/feedback/${item.id}`, {
      method: 'PATCH', json: { text, originalText: item.text },
    }), item.parentId ? '답글을 수정했습니다.' : '피드백을 수정했습니다.');
    if (!result) return false;
    await load(); live.notifyChanged();
    return true;
  }
  async function deleteFeedback(item: Feedback) {
    const query = item.parentId ? '?parentId=' + encodeURIComponent(item.parentId) : '';
    const result = await act(() => api(`/api/feedback/${item.id}${query}`, { method: 'DELETE' }),
      item.parentId ? '답글을 삭제했습니다.' : '피드백을 삭제했습니다.');
    if (!result) return;
    if (activeId === item.id) setActiveId(null);
    await load(); live.notifyChanged();
  }
  async function reassign(item: Feedback, motionId: string) {
    await act(() => api(`/api/feedback/${item.id}`, { method: 'PATCH', json: { motionId } }), '할 일을 구간에 연결했습니다.');
    await load(); live.notifyChanged();
  }

  async function setStatus(status: ReviewStatus) {
    if (!version) return;
    setMenu(null);
    await act(() => api(`/api/versions/${version.id}`, { method: 'PATCH', json: { status } }), `V${version.number}을(를) '${STATUS_LABEL[status]}'(으)로 바꿨습니다.`);
    await load(); live.notifyChanged();
  }

  async function publish() {
    if (!version) return;
    if (editSegments) { toast('먼저 구간 편집을 저장해 주세요.', true); return; }
    if (!confirm(`V${version.number}을(를) 리뷰에 공개할까요? 공유 링크에서 이 버전이 최신으로 열립니다.`)) return;
    await act(() => api(`/api/versions/${version.id}`, { method: 'PATCH', json: { publish: true } }), `V${version.number}을(를) 리뷰에 공개했습니다.`);
    await load(); live.notifyChanged();
  }

  async function saveWorkDate(versionId: string, value: string | null) {
    try { await api(`/api/versions/${versionId}`, { method: 'PATCH', json: { workDate: value } }); await load(); live.notifyChanged(); toast(value ? '작업 날짜를 바꿨습니다.' : '작업 날짜를 올린 날짜로 되돌렸습니다.'); }
    catch (cause) { toast((cause as Error).message, true); }
  }

  async function deleteVersion() {
    if (!version) return;
    setMenu(null);
    if (!confirm(`V${version.number}과 이 버전의 피드백을 삭제할까요? 되돌릴 수 없습니다.`)) return;
    const ok = await act(() => api(`/api/versions/${version.id}`, { method: 'DELETE' }), '버전을 삭제했습니다.');
    if (ok !== undefined) { setVersionId(null); await load(); live.notifyChanged(); }
  }

  function copyFrom(sourceId: string, mode: CopyMode) {
    const source = data?.versions.find((item) => item.id === sourceId);
    if (!version || !source) return;
    const base = editSegments ?? version.segments.map((segment) => ({ ...segment, mergedFrom: [...segment.mergedFrom] }));
    const next = copySegments(base, source.segments, mode, frameCount);
    if (!next.length) { toast(`V${source.number} 구간이 모두 V${version.number} 길이(${frameCount}f)를 벗어납니다.`, true); return; }
    const added = next.filter((segment) => !base.some((item) => item.motionId === segment.motionId)).length;
    if (mode === 'merge' && added === 0) { toast(`V${source.number}에서 가져올 새 구간이 없습니다. 같은 동작이 이미 있거나 빈 프레임이 없습니다.`, true); return; }
    setEditSegments(next);
    setTab('segments');
    toast(mode === 'replace' ? `V${source.number} 구간 ${next.length}개를 불러왔습니다. 확인 후 '구간 저장'을 누르세요.` : `V${source.number}에서 구간 ${added}개를 합쳤습니다. 확인 후 '구간 저장'을 누르세요.`);
  }

  async function saveSegments() {
    if (!version || !editSegments) return;
    setSavingSegments(true);
    const ok = await act(() => api(`/api/versions/${version.id}/segments`, { method: 'PUT', json: { segments: editSegments } }), '구간을 저장했습니다.');
    setSavingSegments(false);
    if (ok !== undefined) { setEditSegments(null); await load(); live.notifyChanged(); }
  }

  function startEdit() {
    if (!version) return;
    showWork();
    pauseAll();
    setExpanded(false);
    setEditSegments(version.segments.map((segment) => ({ ...segment, mergedFrom: [...segment.mergedFrom] })));
    setCompare(null);
    setTab('segments');
  }

  function splitHere() {
    if (!editSegments) return;
    const next = splitSegments(editSegments, frame);
    if (next) setEditSegments(next); else toast('구간 안의 두 번째 프레임 이후에서 나눌 수 있습니다.', true);
  }

  function addHere() {
    if (!editSegments) return;
    const next = addSegmentAt(editSegments, frame, frameCount);
    if (next) setEditSegments(next); else toast('재생 위치를 구간 밖의 빈 프레임으로 옮겨 주세요.', true);
  }

  // ----- references -----
  const references = data?.references ?? [];
  const draggedRef = dragRefId ? references.find((item) => item.id === dragRefId) : null;
  const viewerRef = !split && viewerId ? references.find(item => item.id === viewerId) : null;
  useEffect(() => { setViewerId(null); }, [versionId, viewId]);
  function viewReference(id: string) {
    setDragRefId(null);
    pauseAll();
    setMenu(null);
    setRefsView(null);
    setViewerId(id);
  }
  const { visibleRefs, dockOpen, setDockOpen, toggleRef } = useReferenceDock(data, version?.id ?? null, selectedSegment, frame);
  const dockRefs = visibleRefs.filter(item => !paneRefIds.has(item.id))
    .sort((a, b) => Number(b.frame != null) - Number(a.frame != null));
  const poseFrames = useMemo(() => [...new Set(references.flatMap(item =>
    item.versionId === versionId && item.frame != null && item.frame < timelineLength ? [item.frame] : []))].sort((a, b) => a - b),
  [references, versionId, timelineLength]);
  const dock = useRef<HTMLDivElement>(null);
  function goToPose(target: number) {
    pauseAll();
    if (selectedSegment && limitFrame(target, selectedSegment) !== target) setSelectedMotion(null);
    if (mainCut && limitFrame(target, mainCut) !== target) changeCuts(null, target);
    else seek(target);
    setDockOpen(true);
    if (compact) setTab('refs');
    dock.current?.scrollTo(0, 0);
  }
  function openMonitor(item: Reference, slot?: number) {
    pauseAll();
    const existing = [compare, ...extra].findIndex(p => p?.refId === item.id);
    setMonitor({ item, slot: slot ?? Math.max(0, existing) });
  }
  function importRange(refId: string, range: FrameRange, duration: number, slot: number) {
    if (editSegments) { toast('구간 편집을 마친 뒤 비교할 수 있습니다.', true); return false; }
    reportDuration(refId, duration);
    assignPane(slot, refId);
    const key = 'BCD'[slot] + ':ref:' + refId;
    changeCuts({ ...cuts, [key]: range }, mainCut?.start ?? selectedSegment?.start ?? 0);
    return true;
  }
  async function addReference(form: FormData, selection?: { range: FrameRange; duration: number; slot: number }) {
    if (selection && editSegments) { toast('구간 편집을 마친 뒤 비교할 수 있습니다.', true); return false; }
    const pose = form.get('frame');
    const ok = await act(() => api<{ id: string }>(`/api/works/${workId}/refs`, { method: 'POST', body: form }),
      pose != null ? `V${version?.number} · ${pose}f에 포즈를 붙여넣었습니다.` : '레퍼런스를 추가했습니다.');
    if (!ok) return false;
    if (!selection) setDockOpen(true);
    await load(); live.notifyChanged();
    if (selection) importRange(ok.id, selection.range, selection.duration, selection.slot);
    return true;
  }
  const pastePose = useEffectEvent((event: ClipboardEvent) => {
    if (!version || !data?.permissions.member || dialog || monitor || viewerRef || refsView || document.querySelector('.modal-backdrop, .mobile-actions')) return;
    const file = pastedPose(event);
    if (!file) return;
    event.preventDefault();
    if (file.size > 20_000_000) { toast('포즈 이미지는 20MB 이하로 붙여넣어 주세요.', true); return; }
    userMove();
    pauseAll();
    const form = new FormData();
    form.set('file', file);
    form.set('versionId', version.id);
    form.set('frame', String(main.player.frame));
    form.set('title', '포즈 이미지');
    if (compact) setTab('refs');
    dock.current?.scrollTo(0, 0);
    void addReference(form);
  });
  useEffect(() => {
    const paste = (event: ClipboardEvent) => pastePose(event);
    window.addEventListener('paste', paste);
    return () => window.removeEventListener('paste', paste);
  }, []);
  const dockDrag = useDragReorder((dragged, target, after) => void reorderReferences(dragged, target, after), setDragRefId);
  async function editReference(item: Reference, patch: RefPatch) {
    const ok = await act(() => api(`/api/refs/${item.id}`, { method: 'PATCH', json: patch }), '레퍼런스를 고쳤습니다.');
    if (ok === undefined) return false;
    await load(); live.notifyChanged();
    return true;
  }
  async function duplicateReference(item: Reference, patch: RefPatch) {
    const ok = await act(() => api(`/api/refs/${item.id}`, { method: 'POST', json: patch }), '복사본을 만들었습니다.');
    if (ok === undefined) return false;
    await load(); live.notifyChanged();
    return true;
  }
  async function reorderReferences(dragged: string, target: string, after: boolean) {
    if (!data) return;
    const order = moveId(data.references.map((item) => item.id), dragged, target, after);
    // Show the new order right away; the server copy follows.
    setData({ ...data, references: order.map((refId) => data.references.find((item) => item.id === refId)!) });
    await act(() => api(`/api/works/${workId}/refs`, { method: 'PUT', json: { ids: order } }));
    await load(); live.notifyChanged();
  }
  async function deleteReference(item: Reference) {
    await act(() => api(`/api/refs/${item.id}`, { method: 'DELETE' }));
    await load(); live.notifyChanged();
  }

  // Leaving the view or version ends any path editing.
  useEffect(() => { setPathEdit(null); }, [view?.id]);

  // ----- trajectories -----
  async function addLayers(layers: { name: string; color: string; source: 'max' | 'manual'; points: [number, number, number][] }[]) {
    if (!version || !view) return null;
    const result = await act(() => api<{ ids: string[] }>(`/api/versions/${version.id}/trajectories`, { method: 'POST', json: { layers: layers.map((layer) => ({ ...layer, viewId: view.id })) } }));
    if (!result) return null;
    await load(); live.notifyChanged();
    return result.ids;
  }
  async function createLayer(name: string) {
    const layersNow = version ? layersForView(version.trajectories, view) : [];
    const ids = await addLayers([{ name, color: PATH_COLORS[layersNow.length % PATH_COLORS.length], source: 'manual', points: [] }]);
    if (ids?.[0]) { setPathEdit({ id: ids[0], points: [] }); setHiddenPaths((set) => { const next = new Set(set); next.delete(name); return next; }); }
  }
  async function updateLayer(id: string, patch: Record<string, unknown>) {
    await act(() => api(`/api/trajectories/${id}`, { method: 'PATCH', json: patch }));
    await load(); live.notifyChanged();
  }
  async function deleteLayer(id: string) {
    await act(() => api(`/api/trajectories/${id}`, { method: 'DELETE' }));
    await load(); live.notifyChanged();
  }
  async function savePathEdit() {
    if (!pathEdit) return;
    setSavingPath(true);
    await updateLayer(pathEdit.id, { points: pathEdit.points });
    setSavingPath(false);
    setPathEdit(null);
    toast('궤적을 저장했습니다.');
  }
  function pickPoint(x: number, y: number) {
    if (!pathEdit) return;
    const f = main.player.frame;
    const points = [...pathEdit.points.filter((point) => point[0] !== f), [f, x, y] as [number, number, number]].sort((a, b) => a[0] - b[0]);
    setPathEdit({ ...pathEdit, points });
    if (advance) seek(Math.min(frameCount - 1, f + advance));
  }
  function deleteKeyHere() {
    if (!pathEdit) return;
    setPathEdit({ ...pathEdit, points: pathEdit.points.filter((point) => point[0] !== main.player.frame) });
  }

  // ----- keyboard -----
  const keyHandler = useRef<(event: KeyboardEvent) => void>(() => undefined);
  keyHandler.current = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement;
    if (dialog || document.querySelector('.modal-backdrop, .mobile-actions')) return;
    if (viewerRef) {
      if (event.key === 'Escape' && (!target.closest('input, textarea, select, [contenteditable]') || target.closest('.ref-pane'))) setViewerId(null);
      return;
    }
    if (target.closest('input, textarea, select, [contenteditable]')) return;
    const key = event.key;
    if ((event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && (event.code === 'KeyC' || key.toLowerCase() === 'c')) {
      if (event.defaultPrevented || !version || window.getSelection()?.toString()) return;
      event.preventDefault();
      if (!event.repeat) void act(copyPose, '포즈를 복사했습니다. 원하는 프레임에서 붙여넣으세요.');
      return;
    }
    if (monitor || document.querySelector('.source-monitor')) return;
    if (refsView) { refsKeys.current?.(event); return; }
    if (key === ' ' || key === 'k' || key === 'K') { event.preventDefault(); togglePlay(); return; }
    if (key === 'ArrowLeft' || key === ',') { event.preventDefault(); step(event.shiftKey ? -10 : -1); return; }
    if (key === 'ArrowRight' || key === '.') { event.preventDefault(); step(event.shiftKey ? 10 : 1); return; }
    if (key === 'Home') { event.preventDefault(); seek(main.player.playbackRange().start); return; }
    if (key === 'End') { event.preventDefault(); seek(main.player.playbackRange().end); return; }
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      event.preventDefault();
      if (!segments.length) return;
      const index = segments.findIndex((s) => s.motionId === selectedMotion);
      const nextIndex = index === -1 ? (key === 'ArrowDown' ? 0 : segments.length - 1) : Math.max(0, Math.min(segments.length - 1, index + (key === 'ArrowDown' ? 1 : -1)));
      selectMotion(segments[nextIndex].motionId);
      return;
    }
    if (key === 'Escape') { if (drawing) setDrawing(false); else if (selectedMotion && !editSegments) selectMotion(null); setMenu(null); return; }
    if ((key === 'Delete' || key === 'Backspace') && pathEdit) { event.preventDefault(); deleteKeyHere(); return; }
    if ((event.ctrlKey || event.metaKey) && (key.toLowerCase() === 'y' || (key.toLowerCase() === 'z' && event.shiftKey))) { event.preventDefault(); ink.redo(); return; }
    if ((event.ctrlKey || event.metaKey) && key.toLowerCase() === 'z') { event.preventDefault(); ink.undo(); return; }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (key === 'h' || key === 'H') { setHud((value) => !value); return; }
    if (key === 'l' || key === 'L') { userMove(); setLoop((value) => !value); return; }
    if ((key === 'd' || key === 'D') && data?.permissions.canComment && !pathEdit) { pauseAll(); setDrawing((value) => !value); setTab('feedback'); return; }
    if (key === 'c' || key === 'C') { event.preventDefault(); setTab('feedback'); setTimeout(() => composerRef.current?.focus(), 0); return; }
    if ((key === 's' || key === 'S') && editSegments) { splitHere(); return; }
    if (key === '[' || key === ']') {
      const frames = [...new Set(versionFeedback.flatMap(item => item.frame === null ? [] : [item.frame]))].sort((a, b) => a - b);
      const next = key === ']' ? frames.find((f) => f > frame) : [...frames].reverse().find((f) => f < frame);
      if (next !== undefined) seek(next);
      return;
    }
    if (key === '?') { setDialog('help'); return; }
    if (/^[1-9]$/.test(key) && version && version.views[Number(key) - 1]) { userMove(); if (mainCut) pauseAll(); setViewId(version.views[Number(key) - 1].id); return; }
  };
  useEffect(() => {
    const listener = (event: KeyboardEvent) => keyHandler.current(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  // ----- derived for render -----
  const followIds = useMemo(() => follow ? versionFeedback.filter((item) => feedbackAt(item, frame)).map((item) => item.id) : [], [follow, versionFeedback, frame]);
  const followKey = followIds.join(',');
  // Landing on a frame with feedback (stepping, scrubbing, seeking) brings the feedback tab forward,
  // unless the user is busy editing segments or a path, typing somewhere, or watching playback.
  useEffect(() => {
    if (!followKey || playing || editSegments || pathEdit || sideCollapsed) return;
    const focused = document.activeElement;
    if (focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement || focused instanceof HTMLSelectElement) return;
    setActiveTab('feedback');
  }, [followKey]);
  const markers: Marker[] = versionFeedback.filter((item) => item.frame !== null).map((item) => ({
    id: item.id, frame: item.frame!, endFrame: item.endFrame, done: item.done, sketch: item.strokes.length > 0 || !!item.image,
  }));
  for (const f of ink.frames) {
    markers.push({ id: 'ink-' + f, frame: f, done: false, sketch: true, standalone: true });
  }
  for (const f of poseFrames) markers.push({ id: 'pose-' + f, frame: f, done: false, sketch: false, pose: true });
  const badges = useMemo(() => {
    const counts: Record<string, number> = {};
    const earlier = feedbackList.groups.flatMap(group => version && group.version.number < version.number ? group.items : []);
    for (const segment of segments) {
      const keys = new Set(motionKeys(segment));
      counts[segment.motionId] = versionFeedback.filter(item => !item.done && feedbackInSegment(item, segment)).length
        + earlier.filter(item => !item.done && keys.has(item.motionId ?? '')).length;
    }
    return counts;
  }, [feedbackList, version, versionFeedback, segments]);
  const pathLayers = version ? layersForView(version.trajectories, view).map((layer) => pathEdit?.id === layer.id ? { ...layer, points: pathEdit.points } : layer) : [];
  const openCount = feedbackList.openCount;
  const sideTabs = [
    { id: 'feedback', label: '피드백', Icon: I.Chat, count: openCount },
    { id: 'segments', label: '구간', Icon: I.Scissors, count: 0 },
    { id: 'paths', label: '궤적', Icon: I.Loop, count: pathLayers.length },
    { id: 'refs', label: '레퍼런스', Icon: I.Image, count: references.length },
  ] as const;
  const foldLabel = `${portrait ? '아래' : '오른쪽'} 패널 ${sideCollapsed ? '펼치기' : '접기'}`;
  const showDock = portrait ? !sideCollapsed && !(compact && expanded) : !compact;
  const hasDock = showDock && (dockRefs.length > 0 || poseFrames.length > 0);
  const dockState = hasDock && dockOpen ? 'open' : 'closed';
  /** A folded panel leaves only a small arrow in the top-right corner. */
  const sideArrow = sideCollapsed && !portrait && !(compact && expanded);
  const dockArrow = hasDock && !dockOpen && !sideArrow;
  const workspace = useWorkspace(panelPosition, dockState, sideCollapsed || (compact && expanded), setTab);
  const { editing: customizing, geometry, settings } = workspace;
  const slots = geometry?.slots ?? [];
  const { choices, choose } = useSlotChoices(`${data?.preferenceScope}:${workId}:${panelPosition}`, slots);
  const groups = geometry?.groups ?? [{ tabs: workspace.order, box: undefined }];
  const activeGroups = groups.map(group => ({
    ...group, active: recent.find(id => group.tabs.includes(id)) ?? group.tabs[0],
  }));
  function customize(value: boolean) {
    if (value) {
      pauseAll();
      setExpanded(false);
      if (sideCollapsed) foldSide(false);
    }
    setMenu(null);
    workspace.toggle(value);
  }
  const shownStrokes = playing || !view ? [] : versionFeedback
    .filter((item) => item.frame === frame && item.strokes.length > 0 && (item.viewId === view.id || (item.viewId === null && view.primary)))
    .flatMap((item) => item.strokes);
  shownStrokes.push(...ink.strokes(view?.id, frame));
  const shownImages = playing || !view ? [] : versionFeedback
    .filter((item) => item.frame === frame && item.image && (item.viewId === view.id || (item.viewId === null && view.primary)))
    .map((item) => ({ key: item.id, ...item.image!, src: withShare(item.image!.src, shareToken) }));
  const liveInk = !view || !version ? [] : Object.entries(live.ink).filter(([, item]) => item.versionId === version.id && item.viewId === view.id && item.frame === frame);
  if (!playing) for (const [, item] of liveInk) shownStrokes.push(...item.strokes);
  const outOfRange = view && !main.player.covers(frame) ? `${view.name} 시점은 ${main.player.first}–${main.player.last}f 범위만 있습니다` : null;
  const compareOut = compareView && !side.player.covers(side.player.frame) ? `${compareView.name} 시점은 ${side.player.first}–${side.player.last}f 범위만 있습니다` : null;
  const sameVersionCompare = compareVersion?.id === version?.id;
  const hereSegment = segmentAt(segments, frame);
  const comparePathLayers = compareVersion ? layersForView(compareVersion.trajectories, compareView) : [];
  const paintMain = (ctx: CanvasRenderingContext2D, w: number, h: number) => {
    if (compareView && ghost && !sameVersionCompare) {
      for (const layer of comparePathLayers) if (!hiddenPaths.has(layer.name) && pathLayers.some((own) => own.name === layer.name)) paintTrajectory(ctx, w, h, layer, { frame: side.player.frame, range: pathRange, ghost: true });
    }
    for (const layer of pathLayers) if (!hiddenPaths.has(layer.name) || pathEdit?.id === layer.id) paintTrajectory(ctx, w, h, layer, { frame, range: pathRange, editing: pathEdit?.id === layer.id });
  };
  const paintSide = (ctx: CanvasRenderingContext2D, w: number, h: number) => {
    for (const layer of comparePathLayers) if (!hiddenPaths.has(layer.name)) paintTrajectory(ctx, w, h, layer, { frame: side.player.frame, range: pathRange });
  };
  // Keep each camera's source while the page is open. A copy finishing mid-review must not restart playback.
  const mediaUrl = (camera: View) => {
    if (!sources.current.has(camera.id)) sources.current.set(camera.id, withShare(`/api/media/${camera.id}${camera.review ? '?review=1' : ''}`, shareToken));
    return sources.current.get(camera.id)!;
  };
  /** Work videos offered beside a reference in the main pane, trimmed to the selected motion. */
  const clips: Reference[] = refsView ? reviewVersions.flatMap((v) => v.views.map((camera) => {
    const range = selectedMotion ? segmentForMotion(v, selectedMotion) : null;
    const start = range ? Math.max(0, range.start - camera.offset) : 0;
    const end = range ? range.end + 1 - camera.offset : 0;
    return { id: clipId(camera.id), kind: 'video', title: `V${v.number} · ${camera.name}`, url: mediaUrl(camera),
      start: end > start ? start / FPS : null, end: end > start ? end / FPS : null, versionId: v.id, motionId: null, frame: null } as Reference;
  })) : [];

  if (loadError) return <div className="empty" style={{ height: '100vh' }}><h3>작업을 열 수 없습니다</h3><span>{loadError}</span>{back && <Link className="btn" href={back.href}>{back.label}</Link>}</div>;
  if (!data) return <div className="empty" style={{ height: '100vh' }}><span>불러오는 중…</span></div>;

  const perms = data.permissions;
  const mainCamera = version && view && version.views.length > 1 && <CameraPicker main
    views={version.views} view={view} token={shareToken}
    onSelect={(id) => { userMove(); if (mainCut) pauseAll(); setViewId(id); }}
    onCompare={split ? undefined : () => {
      userMove();
      setCompare({ versionId: version.id, viewId: version.views.find((item) => item.id !== view.id)?.id ?? null });
    }} />;
  /** Top-left controls of a split pane that shows a reference. */
  const refPaneLabel = (sel: PaneSel, item: Reference, slot: number, change: (sel: PaneSel) => void, close: () => void, closeTitle: string) => <>
    <PaneVersionSelect versions={data.versions} value={sel} onChange={(next) => { userMove(); change(next); }} />
    <span className="tag pane-ref-title" title={item.title}>{item.title}</span>
    {(item.kind === 'video' || item.kind === 'youtube') && <button className="btn sm ref-trim" aria-label="비교 영상 구간 선택"
      onClick={() => openMonitor(item, slot)}>[ ]</button>}
    {mainCut && (item.kind === 'video' || item.kind === 'youtube') ? <span className="tag">구간 동기화</span> : item.kind === 'video' && <button className={`btn sm${sel.refSync !== false ? ' active' : ''}`} style={{ height: 24 }} aria-pressed={sel.refSync !== false}
      onClick={() => { userMove(); change({ ...sel, refSync: sel.refSync === false }); }}
      title="켜면 메인 영상의 재생·프레임 이동을 그대로 따라갑니다. 레퍼런스 반복 구간의 시작이 선택한 동작 구간의 첫 프레임에 맞춰집니다.">
      <I.Loop size={12} />동기화</button>}
    <button className="btn sm" style={{ height: 24 }} onClick={close} title={closeTitle}><I.X size={12} /></button>
  </>;
  const liveCount = live.members.length;
  const liveButton = live.joined
    ? <div className="rel">
      <button className="btn sm live-on" onClick={() => setMenu(menu === 'live' ? null : 'live')}><span className="live-dot" />같이 보는 중 {liveCount}<I.ChevronDown size={12} /></button>
      {menu === 'live' && <div className="menu live-menu" style={{ right: 0, top: 36 }}>
        <div className="live-head">{live.isPresenter ? '내 화면(재생 위치·버전·비교·스케치)을 모두가 따라봅니다.' : `${live.presenter?.name ?? '발표자'} 님 화면을 따라보고 있어요.`} 누구든 재생바나 버튼을 움직이면 그 사람이 발표자가 됩니다.</div>
        {live.members.map((member) => <div key={member.id} className="live-member">
          <span className="avatar" style={{ background: avatarColor(member.name) }}>{member.name.slice(0, 1)}</span>
          <span>{member.name}{member.id === live.clientId && <span className="muted"> (나)</span>}</span>
          <span className="spacer" />
          {member.presenter ? <span className="pill">발표자</span> : member.guest && <span className="muted" style={{ fontSize: 11 }}>외부</span>}
        </div>)}
        <hr />
        {!live.isPresenter && <button onClick={() => { live.take(); setMenu(null); }}><I.Play size={14} />내가 발표하기</button>}
        <button onClick={copyLiveLink}><I.Link size={14} />참여 링크 복사</button>
        <button onClick={() => { live.leave(); setMenu(null); }} style={{ color: 'var(--danger)' }}><I.X size={14} />같이 보기 나가기</button>
        {perms.member && <span className="hint">외부 리뷰어는 공유 링크로 이 작업을 열면 참여 버튼이 보여요.</span>}
      </div>}
    </div>
    : <button className={`btn sm${liveCount ? ' live-invite' : ''}`} onClick={() => startLive()} title="같은 화면을 실시간으로 함께 보며 리뷰합니다" disabled={!live.online}>
      {liveCount ? <><span className="live-dot" />{liveCount}명이 같이 보는 중 · 참여</> : <><I.Users size={13} />같이 보기</>}
    </button>;
  const versionActions = <>
    {perms.canUpload && <button className="btn sm" onClick={() => { setMenu(null); setDialog('version'); }}><I.Upload size={13} />새 버전</button>}
    <span className="spacer" />
    {liveButton}
    {version && (version.published
      ? <div className="rel">
        <button className="btn sm" disabled={!perms.canSetStatus} onClick={() => setMenu(menu === 'status' ? null : 'status')} style={{ paddingLeft: 4 }}>
          <StatusPill status={version.status} />{perms.canSetStatus && <I.ChevronDown size={12} />}</button>
        {menu === 'status' && <div className="menu" style={{ right: 0, top: 36 }}>
          {(['pending', 'changes_requested', 'approved'] as ReviewStatus[]).map((status) => <button key={status} onClick={() => void setStatus(status)}><StatusPill status={status} />{status === version.status && <><span className="spacer" /><I.Check size={13} /></>}</button>)}
        </div>}
      </div>
      : <StatusPill status={version.status} published={false} />)}
  </>;
  const moreItems = version && <>
        {perms.canUpload && <button onClick={() => { setMenu(null); setDialog('view'); }}><I.Camera size={14} />이 버전에 카메라 시점 추가</button>}
        {perms.canUpload && <button onClick={() => { setMenu(null); startEdit(); }}><I.Scissors size={14} />동작 구간 편집</button>}
        {!compact && <button onClick={() => { setMenu(null); setDialog('help'); }}><I.Keyboard size={14} />단축키</button>}
        {perms.canUpload && <><hr /><button onClick={() => void deleteVersion()} style={{ color: 'var(--danger)' }}><I.Trash size={14} />V{version.number} 삭제</button></>}
  </>;
  const header = <header className="review-top">
    {back && <Link className="btn ghost icon" href={back.href} title={back.label}><I.ChevronLeft /></Link>}
    {headerExtra}
    {(!headerExtra || (perms.member && !compact)) && <div className="crumbs" style={{ maxWidth: 360 }}>
      {perms.member && <><span>{data.project.name}</span>{data.work.folderPath.map((name, index) => <span key={index} className="row" style={{ gap: 6 }}><I.ChevronRight size={12} />{name}</span>)}<I.ChevronRight size={12} /></>}
      <strong>{data.work.name}</strong>
    </div>}
    {data.versions.length > 0 && <div className="rel" onClick={(event) => event.stopPropagation()}>
      <button className={`version-pick${menu === 'version' ? ' open' : ''}`} aria-haspopup="listbox" aria-expanded={menu === 'version'} aria-label="버전 선택"
        onClick={() => setMenu(menu === 'version' ? null : 'version')}>
        {version ? <><span className={`dot ${version.published ? version.status : 'draft'}`} />V{version.number}</> : '버전'}
        <span className="muted" style={{ fontWeight: 500 }}>/ {data.versions.length}</span>
        <I.ChevronDown size={12} />
      </button>
      {menu === 'version' && <div className="menu version-menu" role="listbox" style={{ left: 0, top: 36 }}>
        {[...data.versions].sort((a, b) => b.number - a.number).map((v) => <button key={v.id} role="option" aria-selected={v.id === version?.id}
          className={`${v.id === version?.id ? 'current' : ''}${compareVersion?.id === v.id && !sameVersionCompare ? ' compare' : ''}`}
          title={`${v.published ? STATUS_LABEL[v.status] : '초안'} · Shift+클릭으로 비교`}
          onClick={(event) => {
            setMenu(null);
            if (event.shiftKey && v.id !== version?.id) { userMove(); setCompare({ versionId: v.id, viewId: null }); setEditSegments(null); }
            else if (v.id !== version?.id) switchVersion(v.id);
          }}>
          <span className={`dot ${v.published ? v.status : 'draft'}`} /><b>V{v.number}</b>
          <span className="spacer" /><StatusPill status={v.status} published={v.published} />
          <span style={{ width: 14, display: 'inline-flex' }}>{v.id === version?.id && <I.Check size={13} />}</span>
        </button>)}
        {data.versions.length > 1 && <div className="menu-hint">Shift+클릭으로 비교</div>}
      </div>}
    </div>}
    {(!hud || compact) && mainCamera}
    {compact ? <>
      {version && !customizing && <button className="btn ghost icon" aria-label={expanded ? '패널 열기' : '영상 크게 보기'} aria-pressed={expanded}
        onClick={() => setExpanded(!expanded)}>{expanded ? <I.Collapse size={19} /> : <I.Expand size={19} />}</button>}
      <button className="btn ghost icon review-more" onClick={() => setMenu('more')} aria-label="더보기" title="더보기"><I.More /></button>
      {(menu === 'more' || menu === 'live' || menu === 'status') && <Modal title={data.work.name} onClose={() => setMenu(null)}>
        <div className="mobile-actions" onClick={(event) => event.stopPropagation()}>
          {versionActions}
          {version && perms.member && moreItems}
        </div>
      </Modal>}
    </> : <>
      {versionActions}
    {perms.member && version && <div className="rel">
      <button className="btn ghost icon sm" onClick={() => setMenu(menu === 'more' ? null : 'more')} aria-label="더보기" title="더보기"><I.More /></button>
      {menu === 'more' && <div className="menu" style={{ right: 0, top: 36 }}>{moreItems}</div>}
    </div>}
    {!perms.member && <button className="btn ghost icon sm" onClick={() => setDialog('help')} title="단축키"><I.Keyboard size={14} /></button>}
    </>}
    {showDock && (dockRefs.length > 0 || poseFrames.length > 0) && <button className={`btn sm${dockOpen ? ' active' : ''}`} onClick={() => setDockOpen(!dockOpen)} title={dockOpen ? "레퍼런스 패널 접기" : "레퍼런스 패널 펼치기"}><I.Image size={13} />레퍼런스 {dockRefs.length}</button>}
    {version && view && <label className="workspace-toggle" title="커스터마이징">
      <input type="checkbox" aria-label="커스터마이징" checked={customizing} onChange={e => customize(e.target.checked)} />
      <span>커스터마이징</span><I.Columns size={15} />
    </label>}
  </header>;

  const toolbar = (bottom: boolean) => {
    const separate = !compact && perms.canComment;
    const showView = settings.viewBottom === bottom;
    const showInk = perms.canComment && (separate ? settings.sketchBottom === bottom : showView);
    if (!showView && !showInk) return null;
    return <DrawToolbar canDraw={showInk && !!version} drawing={drawing} tool={tool} onTool={chooseTool} color={color} onColor={setColor}
      bottom={bottom} handle={separate && showInk ? workspace.grip('sketch', '스케치 도구 이동') : null}
      brush={brush} onBrush={setBrush} opacity={opacity} onOpacity={setOpacity} canUndo={!viewerRef && !refsView && ink.canUndo} canRedo={!viewerRef && !refsView && ink.canRedo}
      onUndo={ink.undo} onRedo={ink.redo} onClear={ink.clear}
      right={showView && version && <>
        {workspace.grip(separate ? 'view' : 'both', separate ? '보기 도구 이동' : '도구 모음 이동')}
        {compact && perms.canComment && <button className={`btn sm sketch-switch${drawing ? ' active' : ''}`} aria-pressed={drawing}
          onClick={() => drawing ? setDrawing(false) : chooseTool(tool)}>{drawing ? <I.Check /> : <I.Pen />}{drawing ? '완료' : '스케치'}</button>}
        {compact && <button className="btn ghost icon mobile-sound" aria-label={muted ? '소리 켜기' : '음소거'} onClick={() => setMuted(!muted)}><I.Audio muted={muted} size={18} /></button>}
        {!compact && version && data.versions.length > 1 && <div className="rel" onClick={(event) => event.stopPropagation()}>
          {compareVersion && !sameVersionCompare && !refsView
            ? <button className="btn sm active" onClick={() => { userMove(); setCompare(null); }}><I.Columns size={13} />V{compareVersion.number}과 비교 중<I.X size={12} /></button>
            : <button className="btn sm" onClick={() => setMenu(menu === 'compare' ? null : 'compare')}><I.Columns size={13} />버전 비교</button>}
          {menu === 'compare' && <div className="menu" style={{ right: 0, top: 36 }}>
            {data.versions.filter((v) => v.id !== version.id).map((v) => <button key={v.id} onClick={() => { userMove(); setCompare({ versionId: v.id, viewId: null }); setMenu(null); setEditSegments(null); }}>
              V{v.number} <span className="spacer" /><StatusPill status={v.status} published={v.published} /></button>)}
          </div>}
        </div>}
        {split && !refsView && <button className={`btn sm cut-toggle${mainCut ? ' active' : ''}`} aria-pressed={!!mainCut}
          title="화면마다 비교할 재생 구간을 블록으로 지정합니다"
          onClick={() => changeCuts(mainCut ? null : {}, mainCut ? frame : tracks[0].range.start)}>
          <I.Scissors size={13} />비교 구간</button>}
        <button className={`btn sm hud-toggle${hud ? ' active' : ''}`} onClick={() => setHud((value) => !value)} title="HUD 켜기/끄기 (H): 버전·시점 표시, 작업 날짜, 프레임 숫자">HUD</button>
        <LayoutPicker value={refsView?.layout ?? activeLayout.id} onChange={applyLayout} open={menu === 'layout'} onOpen={(open) => setMenu(open ? 'layout' : null)} />
      </>} />;
  };

  if (!version || !view) {
    return <div ref={review} className="review review-empty" style={{ gridTemplateRows: '52px 1fr' }}>
      {header}
      <div className="empty">
        <I.Film size={36} />
        <h3>{perms.member ? '아직 올린 영상이 없습니다' : '공개된 버전이 없습니다'}</h3>
        {perms.canUpload && <><span>30fps MP4를 올리면 V1 초안이 만들어집니다.</span><button className="btn primary" onClick={() => setDialog('version')}><I.Upload size={14} />V1 올리기</button></>}
      </div>
      {dialog === 'version' && <NewVersionDialog workId={workId} nextNumber={1} onClose={() => setDialog(null)} onDone={async (id, failed) => { setDialog(null); await load(); live.notifyChanged(); setVersionId(id); setTab('segments'); if (failed.length) toast(viewUploadFailed(failed)); }} />}
    </div>;
  }

  return <div ref={review}
    className={`review workspace${customizing ? ' customizing' : ''}${portrait ? ' portrait' : ''}${expanded && compact ? ' expanded' : ''}`} onClick={() => menu && setMenu(null)}>
    {header}
    {toolbar(false)}
    {toolbar(true)}
    <div className="workspace-main" style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      {customizing && <div className="workspace-guide">
        <span>탭이나 점 6개를 끌어 <b>가장자리에서 분할</b>하거나 <b>가운데에서 합치세요.</b></span>
        <span className="spacer" />
        <button type="button" className="btn sm slot-add" onClick={workspace.createSlot} title="독립 레퍼런스 패널 추가"><I.Plus size={14} />빈 패널</button>
        <button type="button" className="btn sm" onClick={workspace.reset}>기본 배치 복원</button>
        <button type="button" className="btn sm primary" onClick={() => customize(false)}><I.Check size={14} />완료</button>
      </div>}
      {!version.published && <div className="draft-banner">
        <span className="pill draft">초안</span>
        <span><b>V{version.number}은 아직 리뷰어에게 공개되지 않았습니다.</b> <span className="muted">{previous ? `V${previous.number}의 구간을 불러왔습니다. 경계와 수정 메모를 확인한 뒤 공개하세요.` : '동작 구간을 지정한 뒤 공개하세요.'}</span></span>
        <span className="spacer" />
        {perms.canUpload && !editSegments && <button className="btn sm" onClick={startEdit}><I.Scissors size={13} />구간 편집</button>}
        {perms.canUpload && <button className="btn primary sm" onClick={() => void publish()}>리뷰에 공개</button>}
      </div>}
      <div ref={workspace.bodyRef} className={`review-body${geometry ? ' arranged' : ''}${sideCollapsed ? portrait ? ' bottom-collapsed' : ' side-collapsed' : ''}${dockArrow || (sideArrow && dockState === 'closed') ? ' corner-arrow' : ''}`} style={{ flex: 1, minHeight: 0 }}>
        <div className="stage-col" data-panel="stage" style={geometry?.boxes.stage}>
          <div className={`stage${split ? ' split' : ''}`} style={{ gridTemplateAreas: activeLayout.areas, gridTemplateColumns: activeLayout.cols, gridTemplateRows: activeLayout.rows }}>
            {/* Keep the paused work video mounted so returning restores its exact frame and zoom. */}
            <Viewport style={{ gridArea: 'a', visibility: viewerRef ? 'hidden' : undefined }} src={mediaUrl(view)} videoRef={main.ref} scrubRef={main.scrubRef} onLoaded={() => { main.player.seek(limitFrame(main.player.frame, mainCut ?? { start: 0, end: timelineLength - 1 })); }}
              width={view.width} height={view.height} outOfRange={outOfRange}
              label={hud ? <>{!compact && <><span className="tag">V{version.number}</span>{mainCamera}</>}{mainCut ? <span className="tag">A · {mainCut.start}–{mainCut.end}f</span> : selectedSegment && <span className="tag">{selectedSegment.name}</span>}</> : null}
              readout={hud && split ? `${frame}f` : null} date={hud ? <WorkDate version={version} canEdit={perms.canUpload} onSave={saveWorkDate} /> : null}
              drawing={drawing && !outOfRange} shownStrokes={shownStrokes} shownImages={shownImages} color={color} brush={brush} opacity={opacity} tool={tool}
              onStroke={ink.add} paintOverlay={pathLayers.length ? paintMain : undefined} onPick={pathEdit ? pickPoint : undefined}
              onDraft={(stroke) => { draft.current = stroke; shareInk(); }}>
              {pathEdit && <div className="stage-hint"><I.Pen size={12} />{pathLayers.find((layer) => layer.id === pathEdit.id)?.name} · 클릭해서 {frame}f 위치 찍기 <span className="kbd">Del</span> 지우기</div>}
              {live.joined && <div className="live-pill">
                <span className="live-dot" />
                {!live.online
                  ? <span style={{ color: 'var(--warn)' }}>연결이 끊겼어요 · 다시 연결하는 중…</span>
                  : live.isPresenter
                    ? <span><b>내가 조작 중</b> · {live.members.length > 1 ? `${live.members.length - 1}명이 내 화면을 보고 있어요` : '다른 참여자를 기다리는 중'}</span>
                    : <span><b>{live.presenter?.name ?? '발표자'}</b> 님 화면을 따라보는 중 · 내가 움직이면 내 화면으로 바뀌어요</span>}
                {liveInk.length > 0 && !playing && <span className="muted">· {liveInk.map(([, item]) => item.name).filter(Boolean).join(', ')} 그리는 중</span>}
              </div>}
              {ink.error ? <button className="stage-hint ink-error" title={ink.error} onClick={() => void ink.retry()}>스케치 저장 실패 · 다시 시도</button>
                : (drawing || ink.saving) && <div className="stage-hint ink-status"><I.Pen size={12} />{ink.saving ? '스케치 저장 중…' : frame + 'f · 스케치 자동 저장'}{drawing && <span className="kbd">Esc</span>}</div>}
            </Viewport>
            {viewerRef && <RefPane solo style={{ gridArea: 'a' }} item={viewerRef} token={shareToken} sync={null} onDuration={reportDuration}
              label={<>
                <button className="btn sm" onClick={() => setViewerId(null)} title="작업 영상으로 돌아가기 (Esc)">
                  <I.ChevronLeft size={14} />작업 영상으로
                </button>
                <span className="tag pane-ref-title" title={viewerRef.title}>{viewerRef.title}</span>
              </>} />}
            {compareView && compareVersion && <Viewport style={{ gridArea: 'b' }} src={mediaUrl(compareView)} videoRef={side.ref} scrubRef={side.scrubRef} onLoaded={() => side.player.seek(mapToCompare(main.player.frame))}
              width={compareView.width} height={compareView.height} outOfRange={compareOut} readout={hud ? `${side.player.frame}f` : null} date={hud ? <WorkDate version={compareVersion} canEdit={perms.canUpload} onSave={saveWorkDate} /> : null} shownStrokes={ink.strokes(compareView.id, side.player.frame)} paintOverlay={comparePathLayers.length ? paintSide : undefined}
              label={<>
                <PaneVersionSelect versions={data.versions} value={compare!} onChange={(sel) => { userMove(); setCompare(sel); }} />
                <CameraPicker views={compareVersion.views} view={compareView} token={shareToken}
                  onSelect={(id) => { userMove(); setCompare({ versionId: compareVersion.id, viewId: id }); }} />
                {mainCut ? <span className="tag">B · {side.player.range.start}–{side.player.range.end}f</span> : compareSegment ? <span className="tag">{compareSegment.name} · {compareSegment.start}–{compareSegment.end}f</span> : selectedSegment && <span className="tag" style={{ color: 'var(--warn)' }}>대응 구간 없음</span>}
                <button className="btn sm" style={{ height: 24 }} onClick={() => { userMove(); setCompare(null); }} title="비교 닫기"><I.X size={12} /></button>
              </>} />}
            {extraPanes.map((pane) => <Viewport key={pane.index} style={{ gridArea: pane.index === 0 ? 'c' : 'd' }} src={mediaUrl(pane.view)} videoRef={pane.handle.ref} scrubRef={pane.handle.scrubRef}
              onLoaded={() => pane.handle.player.seek(mapFor(pane.segment, pane.index === 0 ? 'C' : 'D')(main.player.frame))}
              shownStrokes={ink.strokes(pane.view.id, pane.handle.player.frame)}
              width={pane.view.width} height={pane.view.height} readout={hud ? `${pane.handle.player.frame}f` : null} date={hud ? <WorkDate version={pane.version} canEdit={perms.canUpload} onSave={saveWorkDate} /> : null}
              outOfRange={!pane.handle.player.covers(pane.handle.player.frame) ? `${pane.view.name} 시점은 ${pane.handle.player.first}–${pane.handle.player.last}f 범위만 있습니다` : null}
              label={<>
                <PaneVersionSelect versions={data.versions} value={pane.sel!} onChange={(next) => { userMove(); setExtra((list) => list.map((sel, i) => i === pane.index ? next : sel)); }} />
                <CameraPicker views={pane.version.views} view={pane.view} token={shareToken}
                  onSelect={(id) => { userMove(); setExtra((list) => list.map((sel, i) => i === pane.index ? { versionId: pane.version.id, viewId: id } : sel)); }} />
                {mainCut ? <span className="tag">{pane.index === 0 ? 'C' : 'D'} · {pane.handle.player.range.start}–{pane.handle.player.range.end}f</span> : pane.segment ? <span className="tag">{pane.segment.name}</span> : selectedSegment && <span className="tag" style={{ color: 'var(--warn)' }}>대응 구간 없음</span>}
                <button className="btn sm" style={{ height: 24 }} onClick={() => closeExtraPane(pane.index)} title="이 화면 닫기"><I.X size={12} /></button>
              </>} />)}
            {compareRef && <RefPane style={{ gridArea: 'b' }} item={compareRef} token={shareToken} onDuration={reportDuration} sync={syncFor('B', compareRef, comparePane.refSync)}
              label={refPaneLabel(compare!, compareRef, 0, (sel) => setCompare(sel), () => { userMove(); setCompare(null); }, '비교 닫기')} />}
            {extraRefPanes.map((pane) => <RefPane key={`ref-${pane.index}`} style={{ gridArea: pane.index === 0 ? 'c' : 'd' }} item={pane.ref} token={shareToken}
              onDuration={reportDuration} sync={syncFor(pane.index === 0 ? 'C' : 'D', pane.ref, pane.refSync)}
              label={refPaneLabel(pane.sel!, pane.ref, pane.index + 1, (next) => setExtra((list) => list.map((sel, i) => i === pane.index ? next : sel)), () => closeExtraPane(pane.index), '이 화면 닫기')} />)}
            {draggedRef && !refsView && <ReferenceDropTargets item={draggedRef} areas={['a', 'b', 'c', 'd'].slice(0, activeLayout.panes)} onPlace={placeReference} onView={split ? undefined : viewReference} />}
          </div>
          {refsView && <ReferenceCompare view={refsView} references={references} clips={clips} versions={reviewVersions} token={shareToken} durations={durations} onDuration={reportDuration}
            onTouch={takeLive} onChange={setRefsView} onClosePane={closeRefsPane} onExit={userMove}
            dragged={draggedRef} onPlace={placeReference} paused={!!monitor || !!dialog} remote={refsRemote} onPlayback={shareRefsPlayback} keys={refsKeys} />}
          {dockArrow && <button type="button" className="panel-arrow" onClick={() => setDockOpen(true)} title="레퍼런스 패널 펼치기" aria-label="레퍼런스 패널 펼치기"><I.ChevronLeft size={16} /></button>}
          <Timeline disabled={!!viewerRef} frameCount={timelineLength} frame={frame} onSeek={seek} segments={segments} selectedMotion={selectedMotion} onSelectMotion={selectMotion}
            editing={!!editSegments} onEditStart={pauseAll} onSegmentsChange={setEditSegments} markers={markers} onMarker={(id) => {
              if (id.startsWith('pose-')) { goToPose(Number(id.slice(5))); return; }
              const item = versionFeedback.find((f) => f.id === id);
              if (item) openFeedback(item);
            }}
            feedbackRange={commentRange} onFeedbackRange={perms.canComment && !editSegments ? (start, end) => {
              setTab('feedback');
              setRangeText(limitFrame(start, rangeBounds) + '~' + limitFrame(end, rangeBounds));
            } : undefined}
            range={mainCut ?? selectedSegment} badges={badges} />
          {mainCut && <CompareRangesPanel tracks={tracks} frame={frame} change={editCut}
            reset={() => changeCuts({}, fitRange(tracks[0].bounds, selectedSegment).start)} seek={seek} waiting={waitingForDuration} />}
          <div className="transport" inert={!!viewerRef}>
            <button className="btn ghost icon jump-end" onClick={() => seek(main.player.playbackRange().start)} title="처음으로 (Home)"><I.ToStart size={15} /></button>
            <button className="btn ghost icon" onClick={() => step(-1)} title="이전 프레임 (←)"><I.StepBack size={15} /></button>
            <button className="play" onClick={togglePlay} title="재생/정지 (Space)">{playing ? <I.Pause size={16} /> : <I.Play size={16} />}</button>
            <button className="btn ghost icon" onClick={() => step(1)} title="다음 프레임 (→)"><I.StepForward size={15} /></button>
            <button className="btn ghost icon jump-end" onClick={() => seek(main.player.playbackRange().end)} title="끝으로 (End)"><I.ToEnd size={15} /></button>
            <div className="frame-counter">
              <input aria-label="프레임" inputMode="numeric" enterKeyHint="go" value={frameField ?? String(frame)} onFocus={() => setFrameField(String(frame))} onChange={(event) => setFrameField(event.target.value)}
                onBlur={() => {
                  if (compact && frameField?.trim() && Number.isInteger(Number(frameField))) seek(Number(frameField));
                  setFrameField(null);
                }}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter') return;
                  if (!compact && Number.isInteger(Number(frameField))) seek(Number(frameField));
                  event.currentTarget.blur();
                }} />
              <small>/ {timelineLength - 1}f</small>
            </div>
            <span className="muted" style={{ fontSize: 12, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {hereSegment ? <>{hereSegment.name} <span className="mono">{frame - hereSegment.start + 1}/{hereSegment.end - hereSegment.start + 1}</span></> : '구간 밖'}
            </span>
            <span className="spacer" />
            {selectedSegment && !mainCut && <button className="btn sm active leave-segment" onClick={() => selectMotion(null)} title="구간 반복 해제 (Esc)">{selectedSegment.name}만 재생<I.X size={12} /></button>}
            <button className={`btn icon${loop ? ' active' : ''}`} onClick={() => { userMove(); setLoop(!loop); }} title="반복 재생 (L)" aria-pressed={loop}><I.Loop size={15} /></button>
            <select className="speed" value={main.player.rate} onChange={(event) => { userMove(); const rate = Number(event.target.value); for (const p of [main.player, side.player, third.player, fourth.player]) p.setRate(rate); }} title="재생 속도">
              {SPEEDS.map((value) => <option key={value} value={value}>{value}×</option>)}
            </select>
            {!compact && <>
            <button className={`btn sm${muted ? '' : ' active'}`} onClick={() => setMuted(!muted)} title="소리">{muted ? '음소거' : '소리 켬'}</button>
            <div className="divider" />
            {perms.canComment && <button className={`btn sm${drawing ? ' active' : ''}`} onClick={() => { if (drawing) setDrawing(false); else chooseTool(tool); }} title="스케치 (D)"><I.Pen size={13} />스케치</button>}
            </>}
          </div>
        </div>
        {!showDock ? null : dockState === 'closed' ? <div /> : <div className="ref-dock" ref={dock} data-panel="dock" style={geometry?.boxes.dock}>
          <div className="ref-dock-head">
            {workspace.grip('dock', '레퍼런스 미리보기 이동')}
            <I.Image size={13} /><span>레퍼런스 {dockRefs.length}</span>
            <span className="spacer" />
            <button className="side-fold" onClick={() => setDockOpen(false)} title="레퍼런스 패널 접기" aria-label="레퍼런스 패널 접기"><I.ChevronRight size={14} /></button>
          </div>
          {!!poseFrames.length && <div className="row pose-navigation">
            <button className="btn sm icon" title="이전 포즈 프레임" aria-label="이전 포즈 프레임" disabled={frame <= poseFrames[0]}
              onClick={() => goToPose(poseFrames.findLast(f => f < frame)!)}><I.ChevronLeft size={13} /></button>
            <span>{frame}f · 포즈 {dockRefs.filter(item => item.frame != null).length}장</span>
            <button className="btn sm icon" title="다음 포즈 프레임" aria-label="다음 포즈 프레임" disabled={frame >= poseFrames.at(-1)!}
              onClick={() => goToPose(poseFrames.find(f => f > frame)!)}><I.ChevronRight size={13} /></button>
          </div>}
          {dockRefs.map((item) => <RefCard key={item.id} item={item} token={shareToken} background={split || !!refsView || !!monitor || !!viewerRef || slots.some(slot => choices[slot.id] === item.id)} onClose={() => toggleRef(item.id)}
            dragHandle={dockDrag.handle(item.id)} dropTarget={perms.member ? dockDrag.target(item.id) : undefined}
            scopeLabel={`${item.versionId ? `V${data.versions.find((v) => v.id === item.versionId)?.number ?? '?'}` : '공통'} · ` + (item.frame != null ? `${item.frame}f 포즈` : item.motionId ? `구간 · ${segments.find((s) => s.motionId === item.motionId || s.mergedFrom.includes(item.motionId!))?.name ?? '이전 구간'}` : '작업 전체')} />)}
        </div>}
        {sideTabs.map(({ id: tab, label: panelLabel }) => {
          const group = activeGroups.find(g => g.active === tab);
          if (!group && !recent.includes(tab)) return null;
          return <Activity key={tab} mode={group ? 'visible' : 'hidden'}>
            <aside className="side" data-panel={tab} aria-label={groups.length > 1 ? panelLabel + ' 패널' : '리뷰 패널'} style={group?.box}>
              {group && <div className="side-head">
                {workspace.grip(group.tabs, panelLabel + ' 패널 묶음 이동')}
                <div className="side-tabs" role="tablist" aria-label="리뷰 메뉴" >
                  {group.tabs.map(t => sideTabs.find(item => item.id === t)!).map(({ id, label, Icon, count }) => <button key={id} className="side-tab" role="tab"
                    data-panel-tab={id} onPointerDown={customizing ? e => workspace.begin(e, [id]) : undefined}
                    aria-selected={tab === id} aria-label={label} title={customizing ? label + ' 탭 이동' : count ? `${label} ${count}` : label} onClick={() => { if (!workspace.dragged.current) setTab(id); }}>
                    <Icon size={19} /><span className="side-tab-label">{label}</span>
                    {count > 0 && <span className="n">{count > 99 ? '99+' : count}</span>}
                  </button>)}
                </div>
                {canFold && !customizing && group === activeGroups[0] && <button className="side-fold" type="button" title={foldLabel} aria-label={foldLabel}
                  aria-expanded={!sideCollapsed} aria-controls={'review-side-content-' + tab} onClick={() => foldSide(!sideCollapsed)}>
                  {sideCollapsed ? <I.ChevronLeft size={18} /> : <I.ChevronRight size={18} />}
                </button>}
              </div>}
              <div id={'review-side-content-' + tab} className="side-content" hidden={sideCollapsed}>
                {tab === 'feedback' && <FeedbackPanel data={data} version={reviewVersions.find(v => v.id === version.id) ?? version} frame={frame} list={feedbackList} onFilter={setFeedbackFilters} activeId={activeId} onOpen={openFeedback}
                  follow={follow} onFollowChange={setFollow} followIds={followIds} playing={playing}
                  rangeText={rangeText} setRangeText={setRangeText} bounds={rangeBounds} range={commentRange} drawing={drawing}
                  onToggleDraw={() => { if (drawing) setDrawing(false); else chooseTool(tool); }} onSubmit={submitFeedback} onToggleDone={toggleDone} onEdit={editFeedback} onDelete={deleteFeedback} onReassign={reassign} composerRef={composerRef} canReassign={perms.canUpload && !editSegments} />}
                {tab === 'segments' && <SegmentsPanel version={version} previous={previous} segments={segments} editing={!!editSegments} canEdit={perms.canUpload}
                  selectedMotion={selectedMotion} onSelect={(segment) => selectMotion(segment.motionId)} onChange={setEditSegments} onStartEdit={startEdit}
                  onSplit={splitHere} onAdd={addHere} onSave={() => void saveSegments()} onCancel={() => setEditSegments(null)} saving={savingSegments} frameCount={frameCount}
                  versions={data.versions} onCopy={copyFrom} />}
                {tab === 'paths' && <TrajectoryPanel view={view} layers={pathLayers} canEdit={perms.member} hidden={hiddenPaths}
                  onToggle={(name) => setHiddenPaths((set) => { const next = new Set(set); if (next.has(name)) next.delete(name); else next.add(name); return next; })}
                  range={pathRange} onRange={setPathRange} ghostAvailable={!!compareView && !sameVersionCompare} ghost={ghost} onGhost={setGhost}
                  edit={pathEdit} advance={advance} onAdvance={setAdvance} frame={frame}
                  onStartEdit={(layer) => { showWork(); setDrawing(false); setPathEdit({ id: layer.id, points: layer.points }); }} onCancelEdit={() => setPathEdit(null)} onSaveEdit={() => void savePathEdit()}
                  onDeleteKey={deleteKeyHere} onCreate={(name) => void createLayer(name)} onImport={() => setDialog('maxImport')}
                  onUpdate={(layer, patch) => void updateLayer(layer.id, patch)} onDelete={(layer) => void deleteLayer(layer.id)} saving={savingPath} />}
                {tab === 'refs' && <ReferencesPanel references={references} frame={frame} onGoToPose={goToPose} onReferenceDrag={setDragRefId}
                  filters={referenceFilters} onFilter={setReferenceFilters}
                  onTrim={openMonitor} onPreview={pauseAll} onView={viewReference} onCompare={compact && !portrait ? placeReference : undefined} panes={refsView?.ids.length ?? activeLayout.panes} slots={refsView || split ? REF_SLOTS.slice(0, refsView?.ids.length ?? activeLayout.panes) : ['B']} segments={segments} versions={reviewVersions} currentVersionId={version?.id ?? null} selectedMotion={selectedMotion} canEdit={perms.member} token={shareToken}
                  hidden={new Set(references.filter((item) => !visibleRefs.includes(item)).map((item) => item.id))} onToggleHidden={toggleRef} onAdd={addReference} onDelete={deleteReference} onEdit={editReference} onDuplicate={duplicateReference} onReorder={(a, b, after) => void reorderReferences(a, b, after)} />}
              </div>
            </aside>
          </Activity>;
        })}
        {slots.map(({ id, box }, index) => <ReferenceSlot key={id} id={id} box={box} number={index + 1}
          handle={workspace.grip(id, `레퍼런스 패널 ${index + 1} 이동`)} references={references} versions={data.versions}
          selected={choices[id]} token={shareToken} dragged={draggedRef} onDuration={reportDuration}
          onSelect={value => choose(id, value)} onClose={() => { choose(id, ''); workspace.closeSlot(id); }} />)}
        {sideArrow && <button type="button" className="panel-arrow" onClick={() => foldSide(false)} title={foldLabel} aria-label={foldLabel}><I.ChevronLeft size={16} /></button>}
        {workspace.guides}
      </div>
    </div>
    <MuteSync muted={muted} video={main.player.video} />
    {monitor && <ReferenceMonitor source={{
      ...(monitor.item.kind === 'youtube' ? { youtube: monitor.item.url } : { src: withShare(monitor.item.url, shareToken) }),
      title: monitor.item.title, start: monitor.item.start, end: monitor.item.end,
    }} initial={cuts?.['BCD'[monitor.slot] + ':ref:' + monitor.item.id]} slot={monitor.slot}
      slots={Math.max(1, (refsView?.ids.length ?? activeLayout.panes) - 1)} canSave={perms.member} onClose={() => setMonitor(null)}
      onImport={async (range, duration, slot, save) => {
        if (editSegments) { toast('구간 편집을 마친 뒤 비교할 수 있습니다.', true); return false; }
        if (save && !await editReference(monitor.item, clipSeconds(range, FPS))) return false;
        return importRange(monitor.item.id, range, duration, slot);
      }} />}
    {dialog === 'version' && <NewVersionDialog workId={workId} nextNumber={(data.versions.at(-1)?.number ?? 0) + 1}
      previousViews={(data.versions.at(-1)?.views ?? []).filter((item) => !item.primary).map((item) => ({ name: item.name, offset: item.offset }))} onClose={() => setDialog(null)}
      onDone={async (id, failed) => { setDialog(null); setCompare(null); showWork(); await load(); live.notifyChanged(); setVersionId(id); setTab('segments'); toast(failed.length ? viewUploadFailed(failed) : '초안을 만들었습니다. 구간을 확인하고 공개하세요.'); }} />}
    {dialog === 'view' && <AddViewDialog versionId={version.id} versionNumber={version.number} onClose={() => setDialog(null)}
      onDone={async (id) => { setDialog(null); main.player.frame = frame; await load(); live.notifyChanged(); setViewId(id); toast('카메라 시점을 추가했습니다.'); }} />}
    {dialog === 'maxImport' && <MaxImportDialog view={view} onClose={() => setDialog(null)} onImport={async (layers) => {
      const ids = await addLayers(layers);
      if (ids) toast(`궤적 ${ids.length}개를 가져왔습니다.`);
      return !!ids;
    }} />}
    {dialog === 'help' && <ShortcutsDialog onClose={() => setDialog(null)} />}
    {dialog === 'guest' && <GuestDialog onClose={() => { setDialog(null); void guestRetry.current?.(null); guestRetry.current = null; }} onSave={(name) => {
      writeLocal(GUEST_KEY, name);
      setGuestName(name);
      setDialog(null);
      void guestRetry.current?.(name);
      guestRetry.current = null;
    }} />}
  </div>;
}

/** The version's work date in the viewport corner. Uploaders click it to change it; it starts as the upload date. */
function WorkDate({ version, canEdit, onSave }: { version: Version; canEdit: boolean; onSave: (versionId: string, value: string | null) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const uploaded = isoDate(version.createdAt);
  const shown = version.workDate ?? uploaded;
  if (editing) {
    const finish = (value: string) => {
      setEditing(false);
      const next = !value || value === uploaded ? null : value;
      if (next !== version.workDate) void onSave(version.id, next);
    };
    return <input className="input work-date-input mono" type="date" autoFocus defaultValue={shown} max="9999-12-31"
      onBlur={(event) => finish(event.target.value)}
      onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') setEditing(false); }} />;
  }
  return <button type="button" className={`frame-readout work-date${canEdit ? ' editable' : ''}`} disabled={!canEdit}
    title={canEdit ? `작업 날짜 (눌러서 바꾸기) · 올린 날짜 ${uploaded.replace(/-/g, '.')}` : '작업 날짜'}
    onClick={() => setEditing(true)}>{shown.replace(/-/g, '.')}</button>;
}

function PaneVersionSelect({ versions, value, onChange }: { versions: Version[]; value: PaneSel; onChange: (sel: PaneSel) => void }) {
  return <select className="select sm pane-version" style={{ width: 'auto', height: 24 }} value={value.refId ? '' : value.versionId}
    onChange={(event) => onChange({ versionId: event.target.value, viewId: null })} aria-label="비교 버전" title="이 화면에 보일 버전">
    {value.refId && <option value="" disabled hidden>버전</option>}
    {versions.map((v) => <option key={v.id} value={v.id}>V{v.number}</option>)}
  </select>;
}

function MuteSync({ muted, video }: { muted: boolean; video: HTMLVideoElement | null }) {
  useEffect(() => { if (video) video.muted = muted; });
  return null;
}

function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const rows: [string, string][] = [
    ['재생 / 정지', 'Space'], ['한 프레임 이동', '← →'], ['10프레임 이동', 'Shift + ← →'], ['이전 / 다음 구간', '↑ ↓'],
    ['구간 처음 / 끝', 'Home End'], ['이전 / 다음 코멘트', '[ ]'], ['반복 재생', 'L'], ['HUD 켜기 / 끄기', 'H'], ['스케치', 'D'],
    ['포즈 복사 (영상·이미지 위)', 'Ctrl + C'], ['현재 프레임에 포즈 붙여넣기', 'Ctrl + V'],
    ['코멘트 입력', 'C'], ['스케치 되돌리기', 'Ctrl + Z'], ['스케치 다시 실행', 'Ctrl + Shift + Z'], ['구간 나누기 (편집 중)', 'S'], ['카메라 시점 전환', '1 – 9'],
    ['궤적 점 지우기 (찍는 중)', 'Del'], ['선택 해제', 'Esc'], ['코멘트 등록', 'Ctrl + Enter'],
  ];
  return <Modal title="단축키" onClose={onClose} wide>
    <div className="shortcut-grid">{rows.map(([label, keys]) => <div key={label}><span>{label}</span><span className="row" style={{ gap: 4 }}>{keys.split(' ').map((key, index) => key === '+' || key === '–' ? <span key={index} className="muted">{key}</span> : <span key={index} className="kbd">{key}</span>)}</span></div>)}</div>
    <span className="hint">버전 탭을 Shift+클릭하면 현재 버전과 나란히 비교합니다. 구간을 고르면 두 버전이 각 구간의 첫 프레임부터 함께 재생됩니다.</span>
  </Modal>;
}

function GuestDialog({ onClose, onSave }: { onClose: () => void; onSave: (name: string) => void }) {
  const [name, setName] = useState('');
  return <Modal title="이름을 알려 주세요" onClose={onClose}
    footer={<><button className="btn" onClick={onClose}>취소</button><button className="btn primary" disabled={!name.trim()} onClick={() => onSave(name.trim())}>확인</button></>}>
    <span className="muted">남긴 피드백에 이 이름이 함께 표시됩니다.</span>
    <input className="input" autoFocus value={name} maxLength={40} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && name.trim()) onSave(name.trim()); }} placeholder="예: 김감독" />
  </Modal>;
}
