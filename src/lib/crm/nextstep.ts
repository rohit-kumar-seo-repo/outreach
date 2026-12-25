// The one next step for a lead that needs you, in plain words, and where a tap should take you:
// the conversation (to answer), or the lead page (to call and log it, or follow up).
// Pure: safe on client and server.

export type NextKind = 'reply' | 'call' | 'followup' | 'checkin' | 'post' | 'meeting';

export interface NextStep {
  kind: NextKind;
  label: string;
  href: string;
}

export function nextStep(lead: {
  id: number;
  attention: 'reply' | 'due' | 'cold' | null;
  replyIntent: string | null;
  /** The in-app conversation their latest reply is in (email thread or WhatsApp chat). */
  replyHref: string | null;
  hasPhone: boolean;
  /** Where their latest message came from; website forms, radar posts and booked calls have their own step. */
  replyChannel?: string | null;
  urgency?: 'now' | 'radar' | 'normal';
  booked?: boolean;
  /** Suspension leads: their status in the list. Those are offered a Google Meet, not "details". */
  suspension?: string | null;
  called?: boolean;
}): NextStep | null {
  const page = `/leads/${lead.id}`;
  const chat = lead.replyHref ?? page;
  if (lead.attention === 'reply') {
    if (lead.urgency === 'radar') return { kind: 'post', label: 'Reply on their post', href: page };
    if (lead.replyChannel === 'website') return lead.hasPhone ? { kind: 'call', label: 'Website enquiry: call them', href: page } : { kind: 'reply', label: 'Website enquiry: email them', href: page };
    switch (lead.replyIntent) {
      case 'callback':
        // Calling happens from the lead page, where the call gets logged.
        return { kind: 'call', label: 'They asked for a call', href: lead.hasPhone ? page : chat };
      case 'question':
        return { kind: 'reply', label: 'Answer their question', href: chat };
      case 'interested':
        if (lead.suspension) return { kind: 'reply', label: 'Still suspended: set up a Google Meet', href: chat };
        return { kind: 'reply', label: 'Interested: send details', href: chat };
      case 'later':
        if (lead.suspension && lead.urgency === 'now') return { kind: 'reply', label: 'Agree on a time', href: chat };
        return { kind: 'reply', label: 'Asked to talk later', href: chat };
      default:
        return { kind: 'reply', label: 'Read and reply', href: chat };
    }
  }
  if (lead.attention === 'due' && lead.booked) return { kind: 'meeting', label: 'Booked call', href: page };
  if (lead.attention === 'due' && !lead.called && (lead.suspension === 'No WhatsApp' || lead.suspension === 'Failed'))
    return { kind: 'call', label: lead.suspension === 'Failed' ? 'WhatsApp did not arrive: call them' : 'Not on WhatsApp: call them', href: page };
  if (lead.attention === 'due') return { kind: 'followup', label: 'Your reminder: follow up', href: page };
  if (lead.attention === 'cold') return { kind: 'checkin', label: 'Check in: gone quiet', href: chat };
  return null;
}
