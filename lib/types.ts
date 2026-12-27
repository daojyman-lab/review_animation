export const FPS = 30;
export const MAX_FRAMES = 1800;

export type ReviewStatus = 'pending' | 'changes_requested' | 'approved';
export const STATUS_LABEL: Record<ReviewStatus, string> = {
  pending: '리뷰 대기',
  changes_requested: '수정 요청',
  approved: '승인',
};

export type ProjectSettings = {
  allowExternalFeedback: boolean;
  allowOldVersions: boolean;
  showTeamFeedback: boolean;
};

export type View = {
  id: string;
  name: string;
  frameCount: number;
  width: number;
  height: number;
  offset: number;
  primary: boolean;
  hasThumb: boolean;
  /** A light playback copy is ready. */
  review: boolean;
};

export type Segment = {
  id: string;
  motionId: string;
  mergedFrom: string[];
  name: string;
  start: number;
  end: number;
  memo: string;
  color: number;
};

/** A motion path drawn over the video. Points are [frame, x, y] with x/y normalized to the frame (0–1). */
export type Trajectory = {
  id: string;
  viewId: string | null;
  name: string;
  color: string;
  source: 'max' | 'manual';
  points: [number, number, number][];
};

export type Version = {
  id: string;
  number: number;
  status: ReviewStatus;
  published: boolean;
  publishedAt: number | null;
  createdAt: number;
  createdBy: string | null;
  /** Work date set by the uploader (YYYY-MM-DD); null means the upload date. */
  workDate: string | null;
  frameCount: number;
  views: View[];
  segments: Segment[];
  trajectories: Trajectory[];
};

export type StrokeTool = 'pen' | 'line' | 'arrow' | 'rect' | 'ellipse';
/** A sketch mark. Shapes (line/arrow/rect/ellipse) keep two points: start and end. `opacity` is 0–1 (default 1). */
export type Stroke = { color: string; width: number; points: [number, number][]; tool?: StrokeTool; opacity?: number };
export const STROKE_TOOLS: StrokeTool[] = ['pen', 'line', 'arrow', 'rect', 'ellipse'];

export type FrameSketch = { id: string; viewId: string; frame: number; stroke: Stroke; mine: boolean };

export type Feedback = {
  id: string;
  versionId: string;
  viewId: string | null;
  frame: number | null;
  /** Inclusive final frame for a range comment. */
  endFrame: number | null;
  motionId: string | null;
  parentId: string | null;
  text: string;
  strokes: Stroke[];
  author: string;
  external: boolean;
  /** Imported from another tool instead of written here. */
  source: 'syncsketch' | 'discord' | null;
  /** A sketch picture laid over the frame (imported SyncSketch drawings). Position and size are 0–1 of the frame. */
  image: { src: string; x: number; y: number; w: number; h: number } | null;
  mine: boolean;
  done: boolean;
  doneVersionId: string | null;
  createdAt: number;
  editedAt: number | null;
};

export type Reference = {
  id: string;
  motionId: string | null;
  /** Version this reference belongs to; null = shared by all versions (공통). */
  versionId: string | null;
  /** Pose images can be pinned to a single frame on this version's timeline. */
  frame: number | null;
  kind: 'youtube' | 'image' | 'video' | 'link';
  title: string;
  url: string;
  start: number | null;
  end: number | null;
  embeddable: boolean;
};

export type Permissions = {
  member: boolean;
  admin: boolean;
  canUpload: boolean;
  canComment: boolean;
  canSetStatus: boolean;
};

export type WorkPayload = {
  project: { id: string; name: string; settings: ProjectSettings };
  work: { id: string; name: string; folderPath: string[] };
  versions: Version[];
  feedback: Feedback[];
  sketches: FrameSketch[];
  references: Reference[];
  permissions: Permissions;
  shareToken: string | null;
  viewerName: string | null;
  /** Identifies the member or share for browser-local preferences. */
  preferenceScope: string;
};

export const SEGMENT_COLORS = ['#5b8cff', '#f0a04b', '#4fd1a5', '#e46f9b', '#b18cff', '#f5d04f', '#5ec8e5', '#ff7a6b'];
