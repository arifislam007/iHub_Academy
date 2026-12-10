// Courses shared by the staff pages (Courses, Class materials, Days & quizzes, Students).
// The course picked last is remembered in this browser so every page opens on it.
import { useCallback, useEffect, useState } from 'react';
import { staffApi } from './api';

export type CourseRow = {
  id: number;
  slug: string;
  title: string;
  titleBn: string;
  description: string;
  status: 'draft' | 'published';
  builtin: boolean;
  createdBy: string | null;
  price: number;
  onSale: boolean;
  saleBatch: string;
  certificateName: string;
  createdAt: string;
  updatedAt: string;
  days?: number;
  students?: number;
  questions?: number;
};

export type QuizKind = 'none' | 'daily' | 'final';

const KEY = 'staff.course';

export const rememberCourse = (slug: string) => {
  try {
    window.localStorage.setItem(KEY, slug);
  } catch {
    /* private mode */
  }
};

const remembered = () => {
  try {
    return window.localStorage.getItem(KEY) || '';
  } catch {
    return '';
  }
};

/** All courses, plus the picked one (remembered across pages). */
export function useCourses() {
  const [courses, setCourses] = useState<CourseRow[]>([]);
  const [slug, setSlugState] = useState(remembered);
  const [error, setError] = useState('');

  const reload = useCallback(async () => {
    try {
      const r = await staffApi<{ courses: CourseRow[] }>('/api/lms/admin/courses');
      setCourses(r.courses);
      setSlugState((s) => (r.courses.some((c) => c.slug === s) ? s : r.courses[0]?.slug || ''));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load courses');
    }
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  const setSlug = (s: string) => {
    rememberCourse(s);
    setSlugState(s);
  };

  return { courses, course: courses.find((c) => c.slug === slug) ?? null, slug, setSlug, reload, error };
}

export const quizLabel = (kind: QuizKind, questions: number, minutes: number) =>
  kind === 'none' ? 'No quiz' : `${kind === 'final' ? 'Final exam' : 'Daily quiz'} · ${questions} MCQ · ${minutes} min`;

/** Course dropdown used at the top of staff pages. Hidden when there is only one course. */
export function CoursePicker({
  courses,
  slug,
  onChange,
}: {
  courses: CourseRow[];
  slug: string;
  onChange: (slug: string) => void;
}) {
  if (courses.length < 2) return null;
  return (
    <label className="flex items-center gap-2 text-sm font-semibold">
      Course
      <select className="form-field w-auto max-w-[22rem] py-2" value={slug} onChange={(e) => onChange(e.target.value)}>
        {courses.map((c) => (
          <option key={c.slug} value={c.slug}>
            {c.title}{c.status === 'draft' ? ' (draft)' : ''}
          </option>
        ))}
      </select>
    </label>
  );
}
