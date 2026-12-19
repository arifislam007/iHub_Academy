// Student LMS API client. The session is an HttpOnly cookie set by /api/lms/login.
import { apiBase, networkErrorMessage } from '../app/lib/freeCourse';

/** 'none' = the day is open but has no quiz */
export type QuizState = 'locked' | 'not_open' | 'open' | 'in_progress' | 'submitted' | 'missed' | 'none';

export type ModuleOverview = {
  id: number;
  day: number;
  titleBn: string;
  titleEn: string;
  /** Topic tags set by staff */
  topics?: string[];
  unlocked: boolean;
  slides: number;
  /** YouTube videos students can watch in this day */
  videos: number;
  progress: { done: number; total: number };
  quiz: {
    kind: 'daily' | 'final' | 'none';
    questions: number;
    minutes: number;
    state: QuizState;
    opensAt: string | null;
    closesAt: string | null;
    attemptId: number | null;
    score: number | null;
    maxScore: number;
  };
};

export type Enrollment = {
  enrollmentId: number;
  course: { slug: string; title: string; titleBn: string };
  batch: string;
  regNo: string | null;
  status: 'active' | 'completed' | 'suspended';
  approvedAt: string | null;
  modules: ModuleOverview[];
  marks: {
    dailyScore: number;
    dailyMax: number;
    dailyOutOf: number;
    dailyScaled: number;
    finalScore: number | null;
    finalMax: number;
    finalOutOf: number;
    finalScaled: number | null;
  };
  certificate: { certificateNo: string } | null;
  /** Whole-course progress: class work ticked plus quizzes handed in */
  summary: { itemsDone: number; itemsTotal: number; quizzesDone: number; quizzesTotal: number; percent: number; completed: boolean };
};

/** A day is complete when its quiz is submitted; a day without a quiz, when all its class work is ticked. */
export const dayDone = (m: ModuleOverview) =>
  m.quiz.state === 'submitted' || (m.quiz.kind === 'none' && m.unlocked && m.progress.total > 0 && m.progress.done >= m.progress.total);

/** One class in the routine (Bangladesh time; online classes have a meeting link) */
export type ClassSession = {
  id: number;
  courseId: number;
  courseTitle: string | null;
  courseTitleBn: string | null;
  batch: string;
  day: number | null;
  dayTitle: string | null;
  title: string | null;
  startsAt: string;
  endsAt: string;
  mode: 'onsite' | 'online';
  room: string | null;
  meetingUrl: string | null;
  trainer: string | null;
  cancelled: boolean;
  note: string | null;
};

export type AttendanceSummary = { present: number; late: number; absent: number; excused: number; total: number; percent: number | null };
export type AttendanceStatus = 'present' | 'late' | 'absent' | 'excused';

export type StudentNotice = { id: number; title: string; body: string; pinned: boolean; publishAt: string; courseTitle: string | null; batch: string | null; read: boolean };

export type PaymentLine = { ref: string; course: string; batch: string; what: string; amount: number; listPrice: number | null; discount: number; coupon: string | null; channel: string; method: string | null; status: 'paid' | 'pending' | 'failed' | 'cancelled'; date: string; receiptKey: string | null };
export type DueLine = { ref: string; course: string; batch: string; what: string; amount: number; since: string };
export type Payments = { history: PaymentLine[]; dues: DueLine[]; paidTotal: number; dueTotal: number };

export type Certificate = { certificateNo: string; issuedAt: string; course: { title: string; titleBn: string } };

export type Me = {
  student: { name: string; phone: string; email: string | null; photoUrl: string | null; memberSince: string };
  enrollments: Enrollment[];
  /** Every certificate earned, also from courses that have ended */
  certificates: Certificate[];
  /** Attendance summary per course (present + late count as attended; excused left out) */
  attendance?: { enrollmentId: number; summary: AttendanceSummary }[];
  /** Assignments still to hand in, graded count, and the next few */
  assignments?: { todo: number; graded: number; next: { id: number; title: string; dueAt: string | null; courseTitleBn: string }[] };
  /** Notice board: unread count + newest */
  notices?: { unread: number; latest: { id: number; title: string; pinned: boolean; publishAt: string; read: boolean }[] };
  /** Next classes within 7 days */
  upcomingClasses?: ClassSession[];
  /** Courses asked for with "pay cash at the centre", waiting for staff to confirm */
  cashRequests?: { orderId: string; amount: number; batch: string; createdAt: string; course: { title: string; titleBn: string } }[];
};

/** Upload the profile picture (sent as the raw file). */
export async function uploadPhoto(file: File): Promise<{ photoUrl: string }> {
  const res = await fetch(`${apiBase}/api/lms/me/photo`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-LMS': '1' },
    body: file,
    signal: AbortSignal.timeout(60000),
  }).catch((err) => {
    throw new ApiError(0, networkErrorMessage(err));
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error || (res.status === 413 ? 'ছবিটি ২ MB-এর চেয়ে ছোট হতে হবে।' : 'ছবি আপলোড করা যায়নি।'), data);
  return data as { photoUrl: string };
}

export type GuideLab = {
  title: string;
  goal: string;
  steps: { do: string; expect: string }[];
  problems: { problem: string; fix: string }[];
};

export type PracticeTask = {
  title: string;
  items: { type: 'step' | 'note'; text: string }[];
  done: string;
};

/** One day: the course overview fields plus its class materials and the student's ticks. */
export type DayDetail = ModuleOverview & {
  enrollmentId: number;
  guide: { intro: string; goals: string[]; labs: GuideLab[]; shortcuts: { keys: string; action: string }[] } | null;
  practice: {
    instructions: string;
    tasks: PracticeTask[];
    extras: { title: string; rows: string[][]; note?: string }[];
    selfCheck: string[];
    homework: string;
  } | null;
  ticks: Record<string, string>;
  resources: LmsResource[];
  videoList: LmsVideo[];
  /** Changes when a trainer uploads new slides, so browsers fetch the new images */
  slidesVersion: string;
};

export type LmsVideo = { id: number; youtubeId: string; title: string; description: string; kind: 'lecture' | 'demo' | 'practice' | 'extra' };

export type LmsResource = { id: number; title: string; fileName: string; size: number; ext: string; createdAt: string };

export const resourceUrl = (enrollmentId: number, moduleId: number, resourceId: number) =>
  `${apiBase}/api/lms/enrollments/${enrollmentId}/modules/${moduleId}/resources/${resourceId}`;

export const slideUrl = (enrollmentId: number, moduleId: number, n: number) =>
  `${apiBase}/api/lms/enrollments/${enrollmentId}/modules/${moduleId}/slides/${n}`;

export type Attempt = {
  id: number;
  kind: 'daily' | 'final';
  moduleId: number;
  startedAt: string;
  deadlineAt: string;
  serverNow: string;
  questions: { id: number; prompt: string; options: string[] }[];
  answers: Record<string, number>;
};

export type QuizResult = {
  id: number;
  kind: 'daily' | 'final';
  moduleId: number;
  score: number;
  maxScore: number;
  submittedAt: string;
  autoSubmitted: boolean;
  answersRevealed: boolean;
  revealAt: string | null;
  review: { prompt: string; options: string[]; chosen: number | null; isCorrect: boolean; correct: number | null }[];
};

export type AttemptLookup = { state: 'in_progress'; attempt: Attempt } | { state: 'submitted'; result: QuizResult };

export class ApiError extends Error {
  status: number;
  data: Record<string, unknown>;
  constructor(status: number, message: string, data: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

/** Fired when the session is gone, so the app can show the login screen. */
export const SESSION_EXPIRED = 'lms:session-expired';

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${apiBase}/api/lms${path}`, {
      method: init.method || 'GET',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-LMS': '1' },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(20000),
    });
  } catch (err) {
    throw new ApiError(0, networkErrorMessage(err));
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && path !== '/login') window.dispatchEvent(new Event(SESSION_EXPIRED));
    throw new ApiError(res.status, (data as { error?: string }).error || 'কিছু একটা সমস্যা হয়েছে। আবার চেষ্টা করুন।', data);
  }
  return data as T;
}

const BN = '০১২৩৪৫৬৭৮৯';
export const bn = (v: number | string) => String(v).replace(/\d/g, (d) => BN[Number(d)]);

const BN_MONTHS = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];

function bnDayPeriod(hour: number) {
  if (hour < 4) return 'রাত';
  if (hour < 6) return 'ভোর';
  if (hour < 12) return 'সকাল';
  if (hour < 15) return 'দুপুর';
  if (hour < 18) return 'বিকাল';
  if (hour < 20) return 'সন্ধ্যা';
  return 'রাত';
}

/** "১৮ ডিসেম্বর, সকাল ১০:৩০" in Bangladesh time (the bn-BD locale mixes in "AM/PM") */
export function bnDateTime(iso: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Dhaka', day: 'numeric', month: 'numeric', hour: 'numeric', minute: '2-digit', hourCycle: 'h23',
    })
      .formatToParts(new Date(iso))
      .map((p) => [p.type, p.value])
  );
  const hour = Number(parts.hour);
  const h12 = hour % 12 || 12;
  return `${bn(parts.day)} ${BN_MONTHS[Number(parts.month) - 1]}, ${bnDayPeriod(hour)} ${bn(h12)}:${bn(parts.minute)}`;
}

export const go = (hash: string) => {
  window.location.hash = hash;
};

/** Hands a just-started attempt or a just-submitted result to the next screen without refetching. */
export const attemptCache = new Map<number, Attempt>();
export const resultCache = new Map<number, QuizResult>();

export function findModule(me: Me, moduleId: number) {
  for (const e of me.enrollments) {
    const m = e.modules.find((x) => x.id === moduleId);
    if (m) return { enrollment: e, module: m };
  }
  return null;
}
