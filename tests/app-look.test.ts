import { existsSync, readFileSync } from 'node:fs';
import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import { direction } from '@/components/motion';
import launch from '@/lib/launch-screens.json';
import { proxy } from '@/proxy';

const png = (file: string) => {
  const b = readFileSync(file);
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
};

describe('iPhone app look', () => {
  it('has a launch picture in the exact size of every iPhone listed (iOS ignores any other size)', () => {
    for (const [w, h, dpr] of launch.phones) {
      const file = `public/splash/${w}x${h}@${dpr}.png`;
      expect(existsSync(file), file).toBe(true);
      expect(png(file)).toEqual([w * dpr, h * dpr]);
    }
    expect(png('public/apple-touch-icon.png')).toEqual([180, 180]);
  });

  it('serves icons and launch pictures before sign-in, and nothing else new', () => {
    const status = (path: string) => proxy(new NextRequest(`https://app.test${path}`)).status;
    expect(status('/splash/393x852@3.png?v=2')).toBe(200);
    expect(status('/apple-touch-icon.png?v=2')).toBe(200);
    expect(status('/splash/../leads')).toBe(307);
    expect(status('/leads')).toBe(307);
  });

  it('slides pages the way you are going', () => {
    expect(direction('/', '/leads')).toContain('page-next');
    expect(direction('/inbox', '/leads')).toContain('page-back');
    expect(direction('/leads', '/leads/12')).toContain('page-next');
    expect(direction('/leads/12', '/leads')).toContain('page-back');
    expect(direction('/settings', '/alerts')).toBe('page-in');
  });
});
