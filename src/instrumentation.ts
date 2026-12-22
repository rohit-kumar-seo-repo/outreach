// Runs once when the web app starts: pick up the saved n8n and WAHA addresses.
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { loadServiceAddresses } = await import('./lib/service-addresses');
    await loadServiceAddresses().catch((err) => console.error('[app] saved addresses not loaded:', (err as Error).message));
  }
}
