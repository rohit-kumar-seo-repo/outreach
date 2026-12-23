import { BarChart3, FileText, Lightbulb, Smartphone, UserX } from 'lucide-react';
import { LinkList } from '@/components/ui';
import { waSessions } from '@/lib/metrics/whatsapp';
import { notLeads } from '@/lib/whatsapp/new-people';

export const metadata = { title: 'WhatsApp: more' };

export default async function WhatsAppMorePage() {
  const [sessions, out] = await Promise.all([waSessions(), notLeads()]);
  const off = sessions.filter((s) => s.status !== 'WORKING').length;
  return (
    <LinkList
      items={[
        { href: '/whatsapp/accounts', icon: <Smartphone size={19} aria-hidden />, title: 'Your WhatsApp numbers', text: off ? `${off} not connected. Reconnect it with a QR code.` : 'All connected.', warn: off > 0 },
        ...(out.length ? [{ href: '/whatsapp/not-leads', icon: <UserX size={19} aria-hidden />, title: `Not leads (${out.length})`, text: 'Chats you took out of the app. Bring one back here.' }] : []),
        { href: '/whatsapp/reports', icon: <BarChart3 size={19} aria-hidden />, title: 'Reports', text: 'Messages sent, delivered and answered, day by day.' },
        { href: '/whatsapp/templates', icon: <FileText size={19} aria-hidden />, title: 'Saved texts', text: 'Your own drafts to reuse. The live campaign messages are under Campaigns.' },
        { href: '/whatsapp/campaigns/new', icon: <Lightbulb size={19} aria-hidden />, title: 'Plan a new campaign', text: 'Writes down an idea. It does not send anything.' },
      ]}
    />
  );
}
