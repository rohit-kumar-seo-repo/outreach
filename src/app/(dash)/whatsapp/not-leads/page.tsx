import { redirect } from 'next/navigation';

/** Moved: everyone you removed is in one list now. */
export default function NotLeadsPage() {
  redirect('/leads/removed');
}
