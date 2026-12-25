// "Check Change" in the n8n workflow "Outreach Dashboard — Suspension Leads (saves one row)".
// The rules are those of refuse() in src/lib/suspension/plan.ts, checked against the sheet as it is right now
// (tests/suspension-n8n.test.ts compares the two). Nothing here sends a message.
const body = $('Suspension Webhook').first().json.body || {};
const rows = $input.all().map((i) => i.json);
const fail = (error) => [{ json: { ok: false, error } }];
const cell = (r, k) => (r[k] === null || r[k] === undefined ? '' : String(r[k]).trim());
const id = typeof body.id === 'string' ? body.id.trim() : '';
const set = body.set && typeof body.set === 'object' && !Array.isArray(body.set) ? body.set : {};
const columns = Object.keys(set);
if (!id || !columns.length || columns.some((k) => typeof set[k] !== 'string')) return fail('Nothing to change.');
const found = rows.filter((r) => cell(r, 'Lead ID') === id);
if (found.length !== 1) return fail('This lead is not in the sheet.');
const row = found[0];
const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const isDay = (v) => /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(v) && !isNaN(Date.parse(v + 'T00:00:00Z')) && new Date(v + 'T00:00:00Z').toISOString().startsWith(v);
const KNOWN = ['Draft', 'Approved', 'Asked', 'Followed Up', 'Meet Due', 'Meet Asked', 'Needs Rohit', 'Rohit Talking', 'Closed', 'No WhatsApp', 'Failed'];
const status = KNOWN.find((x) => x.toLowerCase() === cell(row, 'Status').toLowerCase()) || 'Draft';
const asked = !!cell(row, 'Asked At');
const mail = cell(row, 'Email Status').toLowerCase();
const next = (k) => (k in set ? set[k] : cell(row, k));

const RULES = {
  Status: (v) => {
    if (v === 'Rohit Talking' || v === 'Closed') return '';
    if (v === 'No WhatsApp') return ['Draft', 'Approved', 'Asked', 'Followed Up', 'No WhatsApp'].includes(status) ? '' : 'This lead has already answered.';
    if (v === 'Draft') return asked || !['Approved', 'Draft'].includes(status) ? 'The first message has already gone out.' : '';
    if (v === 'Approved') {
      if (asked || cell(row, 'Last Reply')) return 'The first message has already gone out.';
      if (!['Draft', 'Approved', 'Closed', 'Rohit Talking'].includes(status)) return 'This lead cannot be approved any more.';
      if (!next('Message 1') || !next('Meet Message')) return 'The messages for this lead are not written yet.';
      return isDay(next('Send From')) ? '' : 'Pick the day the first message should go out.';
    }
    if (['Asked', 'Followed Up', 'Meet Asked', 'Needs Rohit'].includes(v) && ['Closed', 'Rohit Talking'].includes(status) && asked) return '';
    return 'This status cannot be set from the app.';
  },
  'Email Status': (v) => (['Draft', 'Approved'].includes(v) && ['', 'draft', 'approved'].includes(mail) ? '' : 'The email cannot be changed any more.'),
  'Send From': (v) => (asked ? 'The first message has already gone out.' : isDay(v) && v >= today ? '' : 'Pick a day from today onwards.'),
  'Email Send From': (v) => (cell(row, 'Email Sent At') ? 'The email has already gone out.' : isDay(v) && v >= today ? '' : 'Pick a day from today onwards.'),
};
const text = (sentAt) => (v) => (cell(row, sentAt) ? 'This message has already gone out.' : v.trim().length < 5 ? 'Write the message first.' : v.length > 700 ? 'Keep it under 700 characters.' : '');
RULES['Message 1'] = text('Asked At');
RULES['Follow-up Message'] = text('Follow-up At');
RULES['Meet Message'] = text('Meet Asked At');

if (id === 'SWITCH') {
  if (columns.length !== 1 || !['ON', 'PAUSE'].includes(set.Status)) return fail('The switch can only be ON or PAUSE.');
} else {
  for (const k of columns) {
    const why = Object.prototype.hasOwnProperty.call(RULES, k) ? RULES[k](set[k]) : 'This cannot be changed from the app.';
    if (why) return fail(why);
  }
}
return [{ json: { ok: true, update: { 'Lead ID': id, ...set }, row: { ...row, ...set } } }];
