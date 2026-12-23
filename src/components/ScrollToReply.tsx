'use client';

// Opening a chat lands on the newest message with the reply box in view (id="reply"), like every chat app. Only when
// it opens: new messages and sending never move the page under your thumb.
import { useEffect } from 'react';

export function ScrollToReply() {
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const list = document.getElementById('chat-messages');
      if (list) list.scrollTop = list.scrollHeight;
      const box = document.getElementById('reply');
      if (!box) return;
      const wide = window.matchMedia('(min-width: 1024px)').matches;
      box.scrollIntoView({ behavior: 'instant', block: wide ? 'nearest' : box.offsetHeight > window.innerHeight - 170 ? 'start' : 'end' });
    });
    return () => cancelAnimationFrame(id);
  }, []);
  return null;
}
