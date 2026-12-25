// Called by the actions that mean "I am dealing with this lead myself" (a reply, a call, a stage, Done, Remove).
// The change is saved here and sent to n8n right after the page has its answer; the worker repeats it if that fails.
import { after } from 'next/server';
import { recordIntegrationError } from '../errors';
import { deliverUpdates, followRemoved, tellSheet, type Took } from './changes';

function deliverSoon() {
  after(() => deliverUpdates().catch(() => undefined));
}

/** Never lets your own action fail: a problem here is reported on the Connections page instead. */
async function quietly(run: () => Promise<number>): Promise<void> {
  try {
    if ((await run()) > 0) deliverSoon();
  } catch (err) {
    await recordIntegrationError('suspension:step', `Suspension leads: ${(err as Error).message}`).catch(() => undefined);
  }
}

export const tookOver = (leadIds: number[], took: Took, by: string) => quietly(() => tellSheet(leadIds, took, by));
export const removedChanged = () => quietly(followRemoved);
