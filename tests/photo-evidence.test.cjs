const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const Module = require('node:module');
const path = require('node:path');
const ts = require('typescript');
const sharp = require('sharp');

const files = new Map();
let capture = null;
let user = { id: 'owner' };
const event = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', status: 'open', local_operation_status: null };
const client = {
  auth: { getUser: async () => ({ data: { user }, error: null }) },
  from(table) {
    const query = { select() { return this; }, eq() { return this; }, async maybeSingle() { return { data: table === 'events' ? event : capture, error: null }; } };
    return query;
  },
  storage: { from() { return {
    async upload(key, bytes) { if (files.has(key)) return { error: { message: 'already exists' } }; files.set(key, Buffer.from(bytes)); return { error: null }; },
    async download(key) { const bytes = files.get(key); return bytes ? { data: new Blob([bytes]), error: null } : { data: null, error: {} }; },
  }; } },
  async rpc(name, args) {
    assert.equal(name, 'register_photo_evidence');
    capture = { id: 'photo-1', captured_at: args.p_captured_at, content_sha256: args.p_sha256 };
    return { data: capture.id, error: null };
  },
};
const filename = path.join(__dirname, '../app/api/photo-evidence/route.ts');
const compiled = ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true } }).outputText;
const loaded = new Module(filename, module);
loaded.filename = filename;
loaded.paths = module.paths;
const originalLoad = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === '@/lib/supabase/bearer') return { bearerToken: req => req.headers.get('authorization')?.replace(/^Bearer /, '') || null, createBearerClient: () => client };
  return originalLoad.call(this, request, parent, isMain);
};
try { loaded._compile(compiled, filename); } finally { Module._load = originalLoad; }
const { POST } = loaded.exports;
async function request(bytes, changes = {}) {
  const form = new FormData();
  for (const [key, value] of Object.entries({ event_id: event.id, device_id: 'camera-1', capture_id: 'capture-1', captured_at_utc: '2026-12-05T14:30:12.123Z', ...changes })) form.set(key, value);
  form.set('image_file', new File([bytes], 'capture.png', { type: 'image/png' }));
  return POST(new Request('http://localhost/api/photo-evidence', { method: 'POST', headers: { authorization: 'Bearer token', 'content-length': '2000' }, body: form }));
}

test('capture validates the image, saves original and normalized JPEG, and rejects conflicting retries', async () => {
  files.clear(); capture = null; user = { id: 'owner' }; event.status = 'open';
  const original = await sharp({ create: { width: 300, height: 200, channels: 3, background: '#c33' } }).png().toBuffer();
  const response = await request(original);
  assert.equal(response.status, 201);
  assert.equal((await response.json()).status, 'received');
  assert.equal(files.size, 2);
  const originalStored = [...files].find(([key]) => key.endsWith('/original'))[1];
  const display = [...files].find(([key]) => key.endsWith('/display.jpg'))[1];
  assert.equal(crypto.createHash('sha256').update(originalStored).digest('hex'), crypto.createHash('sha256').update(original).digest('hex'));
  assert.equal((await sharp(display).metadata()).format, 'jpeg');
  event.status = 'closed';
  assert.equal((await (await request(original)).json()).status, 'already_received');
  assert.equal((await request(original, { captured_at_utc: '2026-12-05T14:30:13Z' })).status, 409);
  event.status = 'open'; capture = null; files.clear();
  assert.equal((await request(original, { captured_at_utc: '2026-02-30T14:30:13Z' })).status, 400);
  assert.equal((await request(Buffer.from('not an image'))).status, 415);
  user = null;
  assert.equal((await request(original)).status, 401);
});
