// YouTube player shared by the student portal and the staff portal.
// Uses YouTube's IFrame Player API (privacy-enhanced youtube-nocookie.com host) so we can tell when a
// student has really watched a video: 80% of its length actually played, or played to the end.
import { useEffect, useRef, useState } from 'react';

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
  }
}

export const thumbUrl = (id: string) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;

export const VIDEO_KINDS = {
  lecture: { bn: 'লেকচার', en: 'Lecture' },
  demo: { bn: 'ডেমো', en: 'Demo' },
  practice: { bn: 'অনুশীলন', en: 'Practice' },
  extra: { bn: 'বাড়তি', en: 'Extra' },
} as const;
export type VideoKind = keyof typeof VIDEO_KINDS;

let apiPromise: Promise<any> | null = null;

/** Load the IFrame Player API once. Rejects if it cannot load (blocked network, ad blocker…). */
export function loadYouTubeApi(): Promise<any> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (apiPromise) return apiPromise;
  apiPromise = new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      apiPromise = null;
      reject(new Error('YouTube player did not load'));
    }, 12000);
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      window.clearTimeout(timer);
      resolve(window.YT);
    };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.async = true;
    s.onerror = () => {
      window.clearTimeout(timer);
      apiPromise = null;
      reject(new Error('YouTube player did not load'));
    };
    document.head.appendChild(s);
  });
  return apiPromise;
}

const WATCHED_SHARE = 0.8;

/**
 * 16:9 YouTube player. onWatched fires once when the viewer has played 80% of the video
 * (time actually played; skipping ahead does not count) or reached the end.
 */
export function YouTubePlayer({ videoId, title, onWatched, onProgress }: {
  videoId: string;
  title: string;
  onWatched?: () => void;
  onProgress?: (share: number) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [fallback, setFallback] = useState(false);
  const watchedCb = useRef(onWatched);
  const progressCb = useRef(onProgress);
  watchedCb.current = onWatched;
  progressCb.current = onProgress;

  useEffect(() => {
    let player: any = null;
    let timer: number | undefined;
    let cancelled = false;
    let played = 0;
    let last: number | null = null;
    let fired = false;

    const fire = () => {
      if (!fired) {
        fired = true;
        watchedCb.current?.();
      }
    };

    loadYouTubeApi()
      .then((YT) => {
        if (cancelled || !host.current) return;
        const el = document.createElement('div');
        host.current.replaceChildren(el);
        player = new YT.Player(el, {
          videoId,
          host: 'https://www.youtube-nocookie.com',
          width: '100%',
          height: '100%',
          playerVars: { rel: 0, modestbranding: 1, playsinline: 1 },
          events: {
            onStateChange: (e: { data: number }) => {
              if (e.data === YT.PlayerState.ENDED) fire();
              if (e.data !== YT.PlayerState.PLAYING) last = null;
            },
          },
        });
        timer = window.setInterval(() => {
          if (!player?.getPlayerState || player.getPlayerState() !== YT.PlayerState.PLAYING) return;
          const t = player.getCurrentTime?.() ?? 0;
          const duration = player.getDuration?.() ?? 0;
          // Count only normal playback (about 1 s per tick, a bit more at 1.5×/2× speed)
          if (last !== null && t > last && t - last <= 2.5) played += t - last;
          last = t;
          if (duration > 0) {
            progressCb.current?.(Math.min(played / duration, 1));
            if (played >= duration * WATCHED_SHARE) fire();
          }
        }, 1000);
      })
      .catch(() => !cancelled && setFallback(true));

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      try {
        player?.destroy?.();
      } catch {
        /* already gone */
      }
    };
  }, [videoId]);

  return (
    <div className="relative w-full overflow-hidden rounded-[1.25rem] bg-ink" style={{ aspectRatio: '16 / 9' }}>
      {fallback ? (
        <iframe
          className="absolute inset-0 h-full w-full"
          src={`https://www.youtube-nocookie.com/embed/${videoId}?rel=0&modestbranding=1&playsinline=1`}
          title={title}
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
          referrerPolicy="strict-origin-when-cross-origin"
          allowFullScreen
        />
      ) : (
        <>
          <img src={thumbUrl(videoId)} alt="" className="absolute inset-0 h-full w-full object-cover opacity-40" aria-hidden="true" />
          <div ref={host} className="absolute inset-0 [&>iframe]:h-full [&>iframe]:w-full" />
        </>
      )}
    </div>
  );
}
