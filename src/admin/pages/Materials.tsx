import { useEffect, useMemo, useState } from 'react';
import {
  BookOpenCheck, CheckCircle2, PlayCircle, ClipboardCheck, ClipboardList, FlaskConical, HelpCircle, Lightbulb, ListChecks, PenLine, Presentation, RefreshCw, Upload, Users,
} from 'lucide-react';
import { apiBase } from '../../app/lib/freeCourse';
import { staffApi } from '../api';
import { GuidePanel, PracticePanel, SlideViewer } from '../../lms/DayView';
import type { DayDetail } from '../../lms/api';
import { DayIcon } from '../../lms/ui';
import { MaterialUploads, type SlidesSource, type StaffResource } from './MaterialUploads';
import { MaterialVideos, type StaffVideo } from './MaterialVideos';
import { QuestionBank } from './QuestionBank';
import { DayContentEditor } from './DayContentEditor';
import { CoursePicker, quizLabel, useCourses, type QuizKind } from '../courses';

type ModuleRow = {
  id: number;
  day_no: number;
  title_bn: string;
  title_en: string;
  quiz_kind: QuizKind;
  quiz_questions: number;
  quiz_minutes: number;
  question_count: number;
  slide_count: number;
  labs: number;
  tasks: number;
  progress_total: number;
};

type Guide = NonNullable<DayDetail['guide']> & { trainer?: { prep: string[]; tips: string[]; checklist: string[] } };

type Material = {
  id: number;
  day: number;
  titleBn: string;
  titleEn: string;
  quizKind: QuizKind;
  builtin: boolean;
  questionCount: number;
  contentUpdated: { by: string | null; at: string } | null;
  quizQuestions: number;
  quizMinutes: number;
  slides: number;
  guide: Guide | null;
  practice: NonNullable<DayDetail['practice']> | null;
  resources: StaffResource[];
  videos: StaffVideo[];
  slidesSource: SlidesSource;
  slidesVersion: string;
};

type ClassProgress = {
  batch: string;
  unlocked: boolean;
  total: number;
  videoIds: number[];
  students: {
    enrollmentId: number;
    regNo: string | null;
    name: string;
    phone: string;
    status: string;
    ticks: Record<string, string>;
    quiz: { score: number | null; maxScore: number; submitted: boolean } | null;
  }[];
};

type Tab = 'slides' | 'videos' | 'guide' | 'practice' | 'trainer' | 'progress' | 'uploads' | 'questions' | 'write';

export function Materials() {
  const { courses, course, slug, setSlug, error: coursesError } = useCourses();
  const [modules, setModules] = useState<ModuleRow[]>([]);
  const [moduleId, setModuleId] = useState<number | null>(null);
  const [material, setMaterial] = useState<Material | null>(null);
  const [tab, setTab] = useState<Tab>('slides');
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0); // bumps after an upload so slides reload
  const [loaded, setLoaded] = useState(false);

  const loadModules = (keepDay = true) =>
    staffApi<{ modules: ModuleRow[] }>(`/api/lms/admin/materials?course=${encodeURIComponent(slug)}`)
      .then((r) => {
        setModules(r.modules);
        // A day picked on the Courses page ("Materials" button) opens first
        const wanted = Number(window.sessionStorage.getItem('staff.day'));
        window.sessionStorage.removeItem('staff.day');
        setModuleId((id) =>
          r.modules.some((m) => m.id === wanted) ? wanted : keepDay && r.modules.some((m) => m.id === id) ? id : r.modules[0]?.id ?? null
        );
        setLoaded(true);
      })
      .catch((e) => setError(e.message));

  useEffect(() => {
    if (!slug) return;
    setLoaded(false);
    setMaterial(null);
    loadModules(false);
  }, [slug]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadMaterial = (id: number, keepVisible = false) => {
    if (!keepVisible) setMaterial(null);
    staffApi<Material>(`/api/lms/admin/materials/${id}`)
      .then((m) => {
        setMaterial(m);
        setTab((t) => {
          if (t === 'write' && m.builtin) return 'slides';
          if (t !== 'slides' || m.slides) return t;
          return m.guide ? 'guide' : m.builtin ? 'videos' : 'uploads';
        });
      })
      .catch((e) => setError(e.message));
  };

  useEffect(() => {
    if (moduleId) loadMaterial(moduleId);
  }, [moduleId]); // eslint-disable-line react-hooks/exhaustive-deps

  const tabs: { id: Tab; label: string; icon: JSX.Element; hidden?: boolean }[] = [
    { id: 'slides', label: 'Slides', icon: <Presentation className="h-5 w-5" />, hidden: !material?.slides },
    { id: 'videos', label: `Videos${material?.videos.length ? ` (${material.videos.length})` : ''}`, icon: <PlayCircle className="h-5 w-5" /> },
    { id: 'guide', label: 'Guided lab', icon: <FlaskConical className="h-5 w-5" />, hidden: !material?.guide },
    { id: 'practice', label: 'Practice', icon: <ClipboardList className="h-5 w-5" />, hidden: !material?.practice },
    { id: 'trainer', label: 'Trainer notes', icon: <Lightbulb className="h-5 w-5" />, hidden: !material?.guide?.trainer },
    { id: 'progress', label: 'Class progress', icon: <Users className="h-5 w-5" /> },
    { id: 'uploads', label: `Uploads${material?.resources.length ? ` (${material.resources.length})` : ''}`, icon: <Upload className="h-5 w-5" /> },
    { id: 'write', label: 'Write lab & practice', icon: <PenLine className="h-5 w-5" />, hidden: material?.builtin !== false },
    { id: 'questions', label: `Quiz questions${material?.questionCount ? ` (${material.questionCount})` : ''}`, icon: <HelpCircle className="h-5 w-5" /> },
  ];

  if (error || coursesError) return <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-800">{error || coursesError}</p>;

  return (
    <div className="space-y-6">
      {courses.length > 1 && (
        <div className="flex flex-wrap items-center gap-3">
          <CoursePicker courses={courses} slug={slug} onChange={setSlug} />
          {course?.status === 'draft' && <span className="pill bg-amber-100 text-amber-900">Draft — students cannot see this course yet</span>}
        </div>
      )}
      {loaded && !modules.length && (
        <p className="rounded-[1.75rem] border border-ink/10 bg-white p-8 text-center text-ink/60">
          This course has no days yet. An admin can add days on the <a className="font-semibold text-shonar underline" href="#courses">Courses</a> page.
        </p>
      )}
      {/* Day picker */}
      <div className="flex gap-3 overflow-x-auto pb-2" role="tablist" aria-label="Day">
        {modules.map((m) => {
          const active = m.id === moduleId;
          return (
            <button
              key={m.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setModuleId(m.id)}
              className={`flex min-w-[170px] shrink-0 items-center gap-3 rounded-2xl border p-3 text-left transition ${active ? 'border-shonar bg-shonar text-white shadow-md' : 'border-ink/10 bg-white hover:border-shonar/50'}`}
            >
              <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${active ? 'bg-white/15' : 'bg-mint text-shonar'}`}>
                <DayIcon day={m.day_no} className="h-5 w-5" />
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-bold">Day {m.day_no}{m.quiz_kind === 'final' ? ' · Final' : ''}{m.quiz_kind === 'daily' && !m.question_count ? ' · no questions' : ''}</span>
                <span className={`block truncate text-xs ${active ? 'text-white/75' : 'text-ink/60'}`}>{m.title_en}</span>
              </span>
            </button>
          );
        })}
      </div>

      {!modules.length && loaded ? null : !material ? (
        <div className="flex justify-center py-20">
          <span className="h-10 w-10 animate-spin rounded-full border-4 border-shonar/20 border-t-shonar" role="status" aria-label="Loading" />
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-4 rounded-[1.75rem] border border-ink/10 bg-white p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
            <div className="font-bangla flex min-w-0 items-center gap-4">
              <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-shonar text-white">
                <DayIcon day={material.day} className="h-7 w-7" />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-bold text-shonar">দিন {material.day}</p>
                <h2 className="text-xl font-bold leading-snug">{material.titleBn}</h2>
                <p className="text-sm text-ink/60">{material.titleEn}</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2 text-sm">
              <span className="pill bg-mint text-shonar">{material.slides} slides</span>
              <span className="pill bg-mint text-shonar">{material.guide?.labs.length ?? 0} labs</span>
              <span className="pill bg-mint text-shonar">{material.practice?.tasks.length ?? 0} practice tasks</span>
              {material.videos.length > 0 && <span className="pill bg-mint text-shonar">{material.videos.length} video{material.videos.length === 1 ? '' : 's'}</span>}
              {material.resources.length > 0 && <span className="pill bg-mint text-shonar">{material.resources.length} file{material.resources.length === 1 ? "" : "s"}</span>}
              {material.slidesSource.type === 'uploaded' && <span className="pill bg-sunrise/30 text-ink">Slides updated</span>}
              <span className="pill bg-sunrise/30 text-ink">{quizLabel(material.quizKind, material.quizQuestions, material.quizMinutes)}</span>
            </div>
          </div>

          <div className="flex gap-2 overflow-x-auto rounded-2xl bg-white p-1.5 ring-1 ring-ink/10" role="tablist" aria-label="Material">
            {tabs.filter((t) => !t.hidden).map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                onClick={() => setTab(t.id)}
                className={`flex flex-1 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl px-4 py-2.5 font-semibold transition-colors ${tab === t.id ? 'bg-shonar text-white shadow' : 'text-ink/70 hover:bg-mint'}`}
              >
                {t.icon}
                {t.label}
              </button>
            ))}
          </div>

          <div className="font-bangla">
            {tab === 'slides' && material.slides > 0 && (
              <>
                <SlideViewer key={`${material.id}-${material.slidesVersion}-${version}`} total={material.slides} url={(n) => `${apiBase}/api/lms/admin/materials/${material.id}/slides/${n}?v=${material.slidesVersion}`} />
                <p className="mt-3 text-sm text-ink/60">Tip: use the full-screen button (top right of the slide) and the ← → keys to present in class.</p>
              </>
            )}
            {tab === 'videos' && (
              <MaterialVideos moduleId={material.id} day={material.day} videos={material.videos} onChanged={() => loadMaterial(material.id, true)} />
            )}
            {tab === 'guide' && material.guide && <GuidePanel guide={material.guide} />}
            {tab === 'practice' && material.practice && <PracticePanel practice={material.practice} />}
            {tab === 'trainer' && material.guide?.trainer && <TrainerNotes trainer={material.guide.trainer} />}
            {tab === 'progress' && <ClassProgressPanel material={material} courseSlug={slug} />}
            {tab === 'questions' && <QuestionBank moduleId={material.id} day={material.day} onChanged={() => loadMaterial(material.id, true)} />}
            {tab === 'write' && !material.builtin && (
              <DayContentEditor
                key={`${material.id}-${material.contentUpdated?.at ?? ''}`}
                moduleId={material.id}
                day={material.day}
                guide={material.guide}
                practice={material.practice}
                updated={material.contentUpdated}
                onSaved={() => { loadMaterial(material.id, true); loadModules(); }}
              />
            )}
            {tab === 'uploads' && (
              <MaterialUploads
                builtin={material.builtin}
                moduleId={material.id}
                day={material.day}
                slides={material.slides}
                slidesSource={material.slidesSource}
                resources={material.resources}
                onChanged={() => {
                  setVersion((v) => v + 1);
                  loadMaterial(material.id, true);
                }}
              />
            )}
          </div>
        </>
      )}
    </div>
  );
}

function TrainerNotes({ trainer }: { trainer: { prep: string[]; tips: string[]; checklist: string[] } }) {
  const card = (title: string, icon: JSX.Element, items: string[], check: boolean) => (
    <section className="rounded-[1.75rem] border border-ink/10 bg-white p-6">
      <h3 className="flex items-center gap-2 text-lg font-bold">{icon}{title}</h3>
      <ul className="mt-4 space-y-3">
        {items.map((it) => (
          <li key={it} className="flex gap-3">
            {check ? (
              <span className="mt-0.5 h-5 w-5 shrink-0 rounded-md border-2 border-ink/25" aria-hidden="true" />
            ) : (
              <Lightbulb className="mt-0.5 h-5 w-5 shrink-0 text-sunrise-deep" aria-hidden="true" />
            )}
            <span>{it}</span>
          </li>
        ))}
      </ul>
    </section>
  );
  return (
    <div className="space-y-4">
      <p className="rounded-2xl bg-mint p-4 text-sm text-ink/80">এই অংশ শুধু ট্রেইনার ও অ্যাডমিন দেখতে পান — শিক্ষার্থীদের পোর্টালে দেখানো হয় না।</p>
      <div className="grid gap-5 lg:grid-cols-3">
        {card('শুরুর আগে প্রস্তুতি', <ClipboardCheck className="h-5 w-5 text-shonar" />, trainer.prep, true)}
        {card('ট্রেইনারের জন্য পরামর্শ', <Lightbulb className="h-5 w-5 text-shonar" />, trainer.tips, false)}
        {card('ল্যাব শেষের চেকলিস্ট', <ListChecks className="h-5 w-5 text-shonar" />, trainer.checklist, true)}
      </div>
    </div>
  );
}

function ClassProgressPanel({ material, courseSlug }: { material: Material; courseSlug: string }) {
  const [batches, setBatches] = useState<string[]>([]);
  const [batch, setBatch] = useState('');
  const [data, setData] = useState<ClassProgress | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    staffApi<{ batches: string[]; batch: string }>(`/api/lms/admin/overview?course=${encodeURIComponent(courseSlug)}`)
      .then((r) => {
        setBatches(r.batches);
        setBatch(r.batch);
      })
      .catch(() => {});
  }, [courseSlug]);

  const load = async (b = batch) => {
    setBusy(true);
    setError('');
    try {
      setData(await staffApi<ClassProgress>(`/api/lms/admin/materials/${material.id}/progress${b ? `?batch=${encodeURIComponent(b)}` : ''}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    load(batch);
  }, [batch, material.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const labs = material.guide?.labs ?? [];
  const tasks = material.practice?.tasks ?? [];
  const selfCheck = material.practice?.selfCheck ?? [];

  // Self-check statements most students marked "needs more practice"
  const needsPractice = useMemo(() => {
    if (!data) return [];
    return selfCheck
      .map((text, i) => ({ text, n: data.students.filter((s) => s.ticks[`self${i + 1}`] === 'more').length }))
      .filter((x) => x.n > 0)
      .sort((a, b) => b.n - a.n);
  }, [data, selfCheck]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm font-semibold">
          Batch
          <select className="form-field w-auto py-2" value={batch} onChange={(e) => setBatch(e.target.value)}>
            {batches.map((b) => <option key={b} value={b}>{b}</option>)}
          </select>
        </label>
        <button type="button" className="brand-button-secondary px-4 py-2 text-sm" onClick={() => load()} disabled={busy}>
          <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" /> Refresh
        </button>
        {data && !data.unlocked && (
          <span className="pill bg-amber-100 text-amber-900">This day is not open for batch {data.batch} yet (Days & quizzes page)</span>
        )}
      </div>
      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}

      {needsPractice.length > 0 && (
        <section className="rounded-[1.75rem] border border-sunrise bg-sunrise/10 p-5">
          <h3 className="font-bold">শিক্ষার্থীরা যেখানে আরও অনুশীলন চেয়েছে</h3>
          <ul className="mt-3 space-y-1.5 text-sm">
            {needsPractice.map((x) => (
              <li key={x.text} className="flex justify-between gap-3"><span>{x.text}</span><span className="font-bold">{x.n} জন</span></li>
            ))}
          </ul>
        </section>
      )}

      <div className="overflow-x-auto rounded-[1.5rem] border border-ink/10 bg-white">
        <table className="w-full min-w-[820px] text-sm">
          <thead className="bg-mint text-left">
            <tr>
              <th className="p-3">Student</th>
              <th className="p-3 text-center">Overall</th>
              {material.slides > 0 && <th className="p-3 text-center">Slides</th>}
              {(data?.videoIds.length ?? 0) > 0 && <th className="p-3 text-center">Videos</th>}
              {labs.map((l, i) => <th key={i} className="p-3 text-center">Lab {i + 1}</th>)}
              <th className="p-3 text-center">Practice tasks</th>
              <th className="p-3">Needs practice</th>
              {material.quizKind !== 'none' && <th className="p-3 text-center">{material.quizKind === 'final' ? 'Final' : 'Quiz'}</th>}
            </tr>
          </thead>
          <tbody>
            {data?.students.map((s) => {
              // Count only items that still exist (e.g. not ticks of a video that was removed or hidden)
              const done = Object.keys(s.ticks).filter((k) => !k.startsWith('self') && (!k.startsWith('video') || data.videoIds.includes(Number(k.slice(5))))).length;
              const pct = data.total ? Math.round((done / data.total) * 100) : 0;
              const more = selfCheck.filter((_, i) => s.ticks[`self${i + 1}`] === 'more');
              return (
                <tr key={s.enrollmentId} className="border-t border-ink/5 align-top">
                  <td className="p-3">
                    <span className="font-semibold">{s.name}</span>
                    <span className="block text-xs text-ink/60">{s.regNo ?? ''} · {s.phone}</span>
                  </td>
                  <td className="p-3">
                    <div className="mx-auto w-20">
                      <div className="h-2 overflow-hidden rounded-full bg-ink/10"><div className="h-full rounded-full bg-shonar" style={{ width: `${pct}%` }} /></div>
                      <p className="mt-1 text-center text-xs font-semibold">{pct}%</p>
                    </div>
                  </td>
                  {material.slides > 0 && (
                    <td className="p-3 text-center">{s.ticks.slides ? <CheckCircle2 className="mx-auto h-5 w-5 text-shonar" aria-label="Viewed" /> : <span className="text-ink/30">—</span>}</td>
                  )}
                  {data.videoIds.length > 0 && (() => {
                    const n = data.videoIds.filter((vid) => s.ticks[`video${vid}`]).length;
                    return <td className={`p-3 text-center font-semibold ${n === data.videoIds.length ? 'text-shonar' : n ? '' : 'text-ink/30'}`}>{n}/{data.videoIds.length}</td>;
                  })()}
                  {labs.map((l, li) => {
                    const n = l.steps.filter((_, si) => s.ticks[`lab${li + 1}.${si + 1}`]).length;
                    return <td key={li} className={`p-3 text-center font-semibold ${n === l.steps.length ? 'text-shonar' : n ? '' : 'text-ink/30'}`}>{n}/{l.steps.length}</td>;
                  })}
                  <td className="p-3 text-center font-semibold">{tasks.filter((_, ti) => s.ticks[`task${ti + 1}`]).length}/{tasks.length}</td>
                  <td className="p-3 text-xs">{more.length ? more.map((m) => <span key={m} className="mb-1 block rounded bg-sunrise/25 px-1.5 py-0.5">{m}</span>) : <span className="text-ink/30">—</span>}</td>
                  {material.quizKind !== 'none' && <td className="p-3 text-center">
                    {s.quiz?.submitted ? <span className="pill bg-mint text-shonar">{s.quiz.score}/{s.quiz.maxScore}</span> : s.quiz ? <span className="text-xs">in progress</span> : <span className="text-ink/30">—</span>}
                  </td>}
                </tr>
              );
            })}
            {data && !data.students.length && (
              <tr><td colSpan={6 + labs.length} className="p-6 text-center text-ink/60">No students enrolled in this batch yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="flex items-center gap-2 text-xs text-ink/60"><BookOpenCheck className="h-4 w-4" aria-hidden="true" /> Students tick slides, lab steps and practice tasks in their portal; “Needs practice” shows their self-check answers.</p>
    </div>
  );
}
