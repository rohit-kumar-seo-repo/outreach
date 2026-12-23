import { redirect } from 'next/navigation';

/** The WhatsApp section opens on the replies. */
export default function WhatsAppPage() {
  redirect('/whatsapp/inbox');
}
