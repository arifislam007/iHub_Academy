import { useEffect } from 'react';

/** The old "#admin" page moved to the staff portal at /admin/ (username + password login). */
export default function Admin() {
  useEffect(() => {
    window.location.replace('/admin/');
  }, []);
  return (
    <section className="flex min-h-screen items-center justify-center bg-cream p-6 text-center">
      <p>
        The admin panel has moved to the <a className="font-semibold text-shonar underline" href="/admin/">Staff Portal</a>.
      </p>
    </section>
  );
}
