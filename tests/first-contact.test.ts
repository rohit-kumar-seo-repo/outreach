import { describe, expect, it } from 'vitest';
import { asksAboutWork, isNotification } from '@/lib/whatsapp/first-contact';

describe('somebody new on WhatsApp', () => {
  it.each([
    'Hi, I need a website for my clinic',
    'Hello, do you do Google Ads for dentists?',
    'My Google Business Profile got suspended, can you help?',
    'Website banwani hai, kitna lagega',
    'SEO karwana hai',
    'I saw your ad on Instagram',
    'What are your charges for SEO?',
    'Can you show me your previous work',
    'Hi, I am looking for someone to run Meta ads for my salon',
  ])('goes on the list by itself: %s', (t) => expect(asksAboutWork(t)).toBe(true));

  it.each([
    'Hi',
    'Dinner tonight?',
    'Happy birthday bhai!',
    'Can you send me the photos from yesterday',
    'Reached home. Good work today',
    'We offer website development at low prices',
    'Our company provides SEO backlinks, interested?',
    'Dear customer, your loan is pre-approved. Click here',
    'I am looking for a job in digital marketing',
    'Need urgent hiring for SEO vacancy',
    'We are not interested in SEO',
    'Limited offer: 50% off on Google Ads course',
    '',
    null,
  ])('waits for your tap: %s', (t) => expect(asksAboutWork(t)).toBe(false));

  it('leaves out company notifications, codes and empty messages, but keeps people', () => {
    const m = (body: string | null, message?: unknown, hasMedia = false) => ({ body, hasMedia, message });
    expect(isNotification(m('Your order has shipped', { templateMessage: {} }))).toBe(true);
    expect(isNotification(m('Pick one', { ephemeralMessage: { message: { buttonsMessage: {} } } }))).toBe(true);
    expect(isNotification(m('123456 is your verification code', { conversation: '' }))).toBe(true);
    expect(isNotification(m('482911 is your OTP'))).toBe(true);
    expect(isNotification(m(null, { reactionMessage: {} }))).toBe(true);
    expect(isNotification(m('  '))).toBe(true);
    expect(isNotification(m('Hi there', { conversation: 'Hi there' }))).toBe(false);
    expect(isNotification(m(null, { audioMessage: {} }, true))).toBe(false);
    expect(isNotification(m('Hi', { ephemeralMessage: { message: { extendedTextMessage: { text: 'Hi' } } } }))).toBe(false);
  });
});
