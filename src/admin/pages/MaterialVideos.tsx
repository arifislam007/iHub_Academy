import { useState, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, Eye, EyeOff, Link2, Loader2, Pencil, Play, Plus, Trash2, Users, X, Youtube } from 'lucide-react';
import { fmtDateTime, staffApi } from '../api';
import { thumbUrl, VIDEO_KINDS, YouTubePlayer, type VideoKind } from '../../lms/youtube';

export type StaffVideo = {
  id: number;
  youtubeId: string;
  title: string;
  description: string;
  kind: VideoKind;
  audience: 'students' | 'staff';
  hidden: boolean;
  position: number;
  addedBy: string | null;
  createdAt: string;
};

type Lookup = { youtubeId: string; title: string; channel: string; checked: boolean };

const kindOptions = Object.entries(VIDEO_KINDS) as [VideoKind, { bn: string; en: string }][];

export function MaterialVideos({ moduleId, day, videos, onChanged }: {
  moduleId: number;
  day: number;
  videos: StaffVideo[];
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [playing, setPlaying] = useState<number | null>(null);
  const [editing, setEditing] = useState<number | null>(null);

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg({ ok: true, text: ok });
      onChanged();
      return true;
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Failed' });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const move = (i: number, dir: -1 | 1) => {
    const ids = videos.map((v) => v.id);
    [ids[i], ids[i + dir]] = [ids[i + dir], ids[i]];
    act(() => staffApi(`/api/lms/admin/materials/${moduleId}/videos/order`, { method: 'POST', body: { ids } }), 'Order saved.');
  };

  const playingVideo = videos.find((v) => v.id === playing);
  const studentCount = videos.filter((v) => v.audience === 'students' && !v.hidden).length;

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] xl:items-start">
      <section className="space-y-4">
        {playingVideo && (
          <div className="rounded-[1.75rem] border border-ink/10 bg-white p-4 sm:p-5">
            <div className="mb-3 flex items-center justify-between gap-3">
              <p className="font-bangla truncate font-bold">{playingVideo.title}</p>
              <button type="button" className="rounded-full p-2 hover:bg-mint" onClick={() => setPlaying(null)} aria-label="Close player"><X className="h-5 w-5" /></button>
            </div>
            <YouTubePlayer key={playingVideo.id} videoId={playingVideo.youtubeId} title={playingVideo.title} />
          </div>
        )}

        <div className="rounded-[1.75rem] border border-ink/10 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink/10 px-5 py-4">
            <h3 className="flex items-center gap-2 font-bold"><Youtube className="h-5 w-5 text-red-600" aria-hidden="true" /> Day {day} videos</h3>
            <span className="text-sm text-ink/60">{studentCount} visible to students · {videos.length} total</span>
          </div>
          {msg && <p role="status" className={`m-4 rounded-xl p-3 text-sm ${msg.ok ? 'bg-mint' : 'bg-red-50 text-red-800'}`}>{msg.text}</p>}
          <ol className="divide-y divide-ink/5">
            {videos.map((v, i) => (
              <li key={v.id} className={`p-4 ${v.hidden ? 'bg-ink/[0.03]' : ''}`}>
                <div className="flex flex-col gap-4 sm:flex-row">
                  <button
                    type="button"
                    className="group relative w-full shrink-0 overflow-hidden rounded-xl bg-ink/10 sm:w-44"
                    style={{ aspectRatio: '16 / 9' }}
                    onClick={() => setPlaying(v.id)}
                    aria-label={`Play ${v.title}`}
                  >
                    <img src={thumbUrl(v.youtubeId)} alt="" loading="lazy" className={`h-full w-full object-cover ${v.hidden ? 'opacity-50' : ''}`} />
                    <span className="absolute inset-0 flex items-center justify-center bg-ink/20 opacity-0 transition group-hover:opacity-100">
                      <Play className="h-10 w-10 fill-white text-white" aria-hidden="true" />
                    </span>
                    <span className="absolute left-1.5 top-1.5 rounded bg-ink/75 px-1.5 text-xs font-bold text-white">{i + 1}</span>
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="pill bg-mint text-shonar">{VIDEO_KINDS[v.kind]?.en ?? v.kind}</span>
                      <span className={`pill ${v.audience === 'students' ? 'bg-mint text-shonar' : 'bg-ink/10'}`}>{v.audience === 'students' ? 'Students' : 'Trainers only'}</span>
                      {v.hidden && <span className="pill bg-amber-100 text-amber-900">Hidden</span>}
                    </div>
                    <p className="font-bangla mt-1.5 font-semibold leading-snug">{v.title}</p>
                    {v.description && <p className="font-bangla mt-1 line-clamp-2 text-sm text-ink/60">{v.description}</p>}
                    <p className="mt-1 text-xs text-ink/50">{v.addedBy || 'staff'} · {fmtDateTime(v.createdAt)}</p>
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      <IconBtn label="Move up" onClick={() => move(i, -1)} disabled={busy || i === 0}><ArrowUp className="h-4 w-4" /></IconBtn>
                      <IconBtn label="Move down" onClick={() => move(i, 1)} disabled={busy || i === videos.length - 1}><ArrowDown className="h-4 w-4" /></IconBtn>
                      <IconBtn label="Edit" onClick={() => setEditing(editing === v.id ? null : v.id)} disabled={busy}><Pencil className="h-4 w-4" /></IconBtn>
                      <IconBtn
                        label={v.hidden ? 'Show to students' : 'Hide'}
                        disabled={busy}
                        onClick={() => act(() => staffApi(`/api/lms/admin/videos/${v.id}`, { method: 'PATCH', body: { hidden: !v.hidden } }), v.hidden ? 'Video is visible again.' : 'Video hidden.')}
                      >
                        {v.hidden ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                      </IconBtn>
                      <IconBtn
                        label={v.audience === 'students' ? 'Make trainers-only' : 'Show to students'}
                        disabled={busy}
                        onClick={() => act(
                          () => staffApi(`/api/lms/admin/videos/${v.id}`, { method: 'PATCH', body: { audience: v.audience === 'students' ? 'staff' : 'students' } }),
                          v.audience === 'students' ? 'Video is now trainers-only.' : 'Students can now watch this video.'
                        )}
                      >
                        <Users className="h-4 w-4" />
                      </IconBtn>
                      <IconBtn
                        label="Delete"
                        danger
                        disabled={busy}
                        onClick={() => window.confirm(`Delete “${v.title}”? Students' "watched" ticks for it are removed too.`) &&
                          act(() => staffApi(`/api/lms/admin/videos/${v.id}`, { method: 'DELETE' }), 'Video deleted.')}
                      >
                        <Trash2 className="h-4 w-4" />
                      </IconBtn>
                    </div>
                  </div>
                </div>
                {editing === v.id && (
                  <EditVideo video={v} busy={busy} onCancel={() => setEditing(null)} onSave={async (body) => {
                    if (await act(() => staffApi(`/api/lms/admin/videos/${v.id}`, { method: 'PATCH', body }), 'Video saved.')) setEditing(null);
                  }} />
                )}
              </li>
            ))}
            {!videos.length && <li className="p-8 text-center text-sm text-ink/50">No videos for this day yet. Add one with a YouTube link.</li>}
          </ol>
        </div>
      </section>

      <AddVideo moduleId={moduleId} busy={busy} act={act} />
    </div>
  );
}

function IconBtn({ label, onClick, disabled, danger, children }: { label: string; onClick: () => void; disabled?: boolean; danger?: boolean; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className={`flex h-9 w-9 items-center justify-center rounded-full border border-ink/15 bg-white disabled:opacity-40 ${danger ? 'hover:border-red-300 hover:text-red-700' : 'hover:border-shonar hover:text-shonar'}`}
    >
      {children}
    </button>
  );
}

function EditVideo({ video, busy, onCancel, onSave }: {
  video: StaffVideo;
  busy: boolean;
  onCancel: () => void;
  onSave: (body: { title: string; description: string; kind: VideoKind }) => void;
}) {
  const [title, setTitle] = useState(video.title);
  const [description, setDescription] = useState(video.description);
  const [kind, setKind] = useState<VideoKind>(video.kind);
  return (
    <form
      className="mt-4 grid gap-3 rounded-2xl bg-cream p-4 sm:grid-cols-[minmax(0,1fr)_160px]"
      onSubmit={(e) => {
        e.preventDefault();
        onSave({ title, description, kind });
      }}
    >
      <input className="form-field font-bangla py-2.5" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} aria-label="Title" required />
      <select className="form-field py-2.5" value={kind} onChange={(e) => setKind(e.target.value as VideoKind)} aria-label="Type">
        {kindOptions.map(([k, l]) => <option key={k} value={k}>{l.en} · {l.bn}</option>)}
      </select>
      <textarea className="form-field font-bangla min-h-[70px] py-2.5 sm:col-span-2" value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} aria-label="Description" placeholder="Short description (optional)" />
      <div className="flex gap-2 sm:col-span-2">
        <button type="submit" className="brand-button-green px-5 py-2 text-sm" disabled={busy || !title.trim()}>Save</button>
        <button type="button" className="brand-button-secondary px-5 py-2 text-sm" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function AddVideo({ moduleId, busy, act }: { moduleId: number; busy: boolean; act: (fn: () => Promise<unknown>, ok: string) => Promise<boolean> }) {
  const [url, setUrl] = useState('');
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [kind, setKind] = useState<VideoKind>('lecture');
  const [audience, setAudience] = useState<'students' | 'staff'>('students');

  const check = async () => {
    setChecking(true);
    setError('');
    setLookup(null);
    try {
      const r = await staffApi<Lookup>('/api/lms/admin/videos/lookup', { method: 'POST', body: { url } });
      setLookup(r);
      if (!title) setTitle(r.title);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not check the link');
    } finally {
      setChecking(false);
    }
  };

  const reset = () => {
    setUrl('');
    setLookup(null);
    setTitle('');
    setDescription('');
    setKind('lecture');
    setAudience('students');
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await act(
      () => staffApi(`/api/lms/admin/materials/${moduleId}/videos`, { method: 'POST', body: { url, title, description, kind, audience } }),
      audience === 'students' ? 'Video added — students can watch it now.' : 'Video added (trainers only).'
    );
    if (ok) reset();
  };

  return (
    <form onSubmit={submit} className="space-y-4 rounded-[1.75rem] border border-ink/10 bg-white p-6 xl:sticky xl:top-8">
      <h3 className="flex items-center gap-2 text-lg font-bold"><Plus className="h-5 w-5 text-shonar" aria-hidden="true" /> Add a YouTube video</h3>
      <div>
        <label className="mb-1.5 block text-sm font-semibold" htmlFor={`yt-url-${moduleId}`}>YouTube link</label>
        <div className="flex gap-2">
          <input
            id={`yt-url-${moduleId}`}
            className="form-field py-2.5"
            placeholder="https://youtu.be/…"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              setLookup(null);
            }}
            onBlur={() => url && !lookup && !checking && check()}
            required
          />
          <button type="button" className="brand-button-secondary shrink-0 px-4 py-2 text-sm" onClick={check} disabled={!url || checking}>
            {checking ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Link2 className="h-4 w-4" aria-hidden="true" />} Check link
          </button>
        </div>
        <p className="mt-1 text-xs text-ink/60">Upload the video to YouTube as <strong>Unlisted</strong> (not Private) with embedding allowed, then paste its link.</p>
      </div>

      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}

      {lookup && (
        <div className="flex gap-3 rounded-2xl bg-mint/60 p-3">
          <img src={thumbUrl(lookup.youtubeId)} alt="" className="w-28 shrink-0 rounded-lg object-cover" style={{ aspectRatio: '16 / 9' }} />
          <div className="min-w-0 text-sm">
            <p className="font-semibold">{lookup.checked ? 'Video found ✓' : 'Link looks right'}</p>
            {lookup.channel && <p className="truncate text-ink/70">Channel: {lookup.channel}</p>}
            {!lookup.checked && <p className="text-ink/60">YouTube could not be reached to check it — enter the title yourself.</p>}
          </div>
        </div>
      )}

      <div>
        <label className="mb-1.5 block text-sm font-semibold" htmlFor={`yt-title-${moduleId}`}>Title</label>
        <input id={`yt-title-${moduleId}`} className="form-field font-bangla py-2.5" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder="Filled in from YouTube — you can change it" />
      </div>
      <div>
        <label className="mb-1.5 block text-sm font-semibold" htmlFor={`yt-desc-${moduleId}`}>Description (optional)</label>
        <textarea id={`yt-desc-${moduleId}`} className="form-field font-bangla min-h-[70px] py-2.5" value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} placeholder="যেমন: Mouse ব্যবহারের ডেমো" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1.5 block text-sm font-semibold" htmlFor={`yt-kind-${moduleId}`}>Type</label>
          <select id={`yt-kind-${moduleId}`} className="form-field py-2.5" value={kind} onChange={(e) => setKind(e.target.value as VideoKind)}>
            {kindOptions.map(([k, l]) => <option key={k} value={k}>{l.en} · {l.bn}</option>)}
          </select>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-semibold" htmlFor={`yt-aud-${moduleId}`}>Who can watch</label>
          <select id={`yt-aud-${moduleId}`} className="form-field py-2.5" value={audience} onChange={(e) => setAudience(e.target.value as 'students' | 'staff')}>
            <option value="students">Students</option>
            <option value="staff">Trainers & admins only</option>
          </select>
        </div>
      </div>
      <button type="submit" className="brand-button-green w-full" disabled={busy || !url}>
        {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <Plus className="h-5 w-5" aria-hidden="true" />} Add video
      </button>
      <p className="text-xs text-ink/60">Students’ videos count towards the day’s progress. A video is marked watched when a student plays 80% of it or reaches the end.</p>
    </form>
  );
}
