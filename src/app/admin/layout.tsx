import { redirect } from 'next/navigation';
import AdminSignOut from '@/components/AdminSignOut';
import { getOperator } from '@/lib/auth';

export const dynamic = 'force-dynamic';

/** Every /admin route is behind staff auth; there is no unauthenticated view. */
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const operator = await getOperator().catch(() => null);
  if (!operator) redirect('/signin?next=/admin');

  const links: { href: string; label: string; roles: string[] }[] = [
    { href: '/admin', label: 'Board', roles: ['admin', 'kitchen'] },
    { href: '/admin/driver', label: 'Driver', roles: ['admin', 'driver', 'kitchen'] },
    { href: '/admin/reports', label: 'Reports', roles: ['admin'] },
    { href: '/admin/settings', label: 'Settings', roles: ['admin'] },
  ];

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-10 border-b border-stone-200 bg-white/95 backdrop-blur dark:border-stone-800 dark:bg-stone-900/95">
        <nav aria-label="Operator" className="mx-auto flex max-w-4xl items-center gap-1 overflow-x-auto px-3 py-2">
          {links
            .filter((l) => operator.role === 'admin' || l.roles.includes(operator.role))
            .map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="rounded-lg px-3 py-2 text-sm font-medium hover:bg-stone-100 dark:hover:bg-stone-800"
              >
                {link.label}
              </a>
            ))}
          <span className="ml-auto shrink-0 pl-3 text-xs text-stone-500 dark:text-stone-400">
            {operator.email}
          </span>
          <AdminSignOut />
        </nav>
      </header>
      <main id="main">{children}</main>
    </div>
  );
}
