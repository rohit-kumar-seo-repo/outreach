import { Download, Gauge, Send } from 'lucide-react';
import { LinkList } from '@/components/ui';

export const metadata = { title: 'Results: more' };

export default function ResultsMorePage() {
  return (
    <LinkList
      items={[
        { href: '/overview', icon: <Gauge size={19} aria-hidden />, title: 'Performance', text: 'Sent, reply and bounce rates over time.' },
        { href: '/sending', icon: <Send size={19} aria-hidden />, title: 'Sending', text: 'What each mailbox and number sent, and its limits.' },
        { href: '/reports', icon: <Download size={19} aria-hidden />, title: 'Exports', text: 'Download leads and messages as a file.' },
      ]}
    />
  );
}
