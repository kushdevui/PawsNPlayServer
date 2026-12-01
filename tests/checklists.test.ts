import { beforeEach, describe, expect, it } from 'vitest';
import { ChecklistModel } from '../src/modules/checklists/checklists.model.js';
import { expectError, ids, seededWorld, type Clients } from './helpers.js';

let c: Clients;
let id: (mockId: string) => string;

beforeEach(async () => {
  ({ c, id } = await seededWorld());
});

/** What the app's /checklist page sends: who it is, and every line with its tick. */
const validBody = (overrides: Record<string, unknown> = {}) => ({
  parentName: 'Asha Rao',
  dogName: 'Kaju',
  phone: '+91 98765 43210',
  items: [
    { id: 'waiver', section: 'Paperwork', text: 'Boarding Consent & Waiver signed', checked: true },
    { id: 'ticks', section: 'Your dog today', text: 'No ticks or fleas (we also check on arrival)', checked: true },
    { id: 'leash', section: 'What you are sending with your dog', text: 'Collar and leash', checked: false },
  ],
  ...overrides,
});

const create = async (overrides: Record<string, unknown> = {}) => {
  const res = await c.anonymous.post('/checklists', validBody(overrides));
  expect(res.status).toBe(201);
  return res.body.data.id as string;
};

describe('POST /checklists (public)', () => {
  it('stores the submission without a login (201 { id, createdAt })', async () => {
    const res = await c.anonymous.post('/checklists', validBody({ dogName: '  Kaju  ' }));
    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({ id: expect.stringMatching(/^[0-9a-f]{24}$/), createdAt: expect.any(String) });

    const stored = await ChecklistModel.findById(res.body.data.id).lean();
    expect(stored).toMatchObject({ parentName: 'Asha Rao', dogName: 'Kaju', phone: '+91 98765 43210', status: 'new' });
    expect(stored?.items).toHaveLength(3);
    expect(stored?.items[2]).toEqual({ id: 'leash', section: 'What you are sending with your dog', text: 'Collar and leash', checked: false });
    expect(stored?.ipHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(stored)).not.toMatch(/127\.0\.0\.1|::1/); // no raw IP
  });

  it('honeypot filled -> 201 with a fake id, nothing stored', async () => {
    const res = await c.anonymous.post('/checklists', validBody({ website: 'http://spam.example' }));
    expect(res.status).toBe(201);
    expect(await ChecklistModel.countDocuments()).toBe(0);
  });

  it.each([
    ['parentName', 'Please enter your name.'],
    ['dogName', "Please enter your dog's name."],
    ['phone', 'Please enter a valid phone number.'],
    ['items', 'Please check the list and try again.'],
  ])('missing %s -> 422 with a friendly message', async (field, message) => {
    const body: Record<string, unknown> = validBody();
    delete body[field];
    expectError(await c.anonymous.post('/checklists', body), 422, 'VALIDATION_ERROR', message);
    expect(await ChecklistModel.countDocuments()).toBe(0);
  });

  it('rejects a bad phone, an empty list, duplicate item ids and a non-boolean tick', async () => {
    expectError(await c.anonymous.post('/checklists', validBody({ phone: 'call me' })), 422, 'VALIDATION_ERROR', 'Please enter a valid phone number.');
    expectError(await c.anonymous.post('/checklists', validBody({ items: [] })), 422, 'VALIDATION_ERROR');
    const dup = { id: 'waiver', section: 'Paperwork', text: 'Again', checked: true };
    expectError(await c.anonymous.post('/checklists', validBody({ items: [dup, dup] })), 422, 'VALIDATION_ERROR');
    const bad = { id: 'waiver', section: 'Paperwork', text: 'Signed', checked: 'yes' };
    expectError(await c.anonymous.post('/checklists', validBody({ items: [bad] })), 422, 'VALIDATION_ERROR');
  });
});

describe('GET /checklists (admin, staff)', () => {
  it('lists newest first with tick counts; status filter and search', async () => {
    const first = await create({ dogName: 'Kaju' });
    const second = await create({ dogName: 'Bruno', parentName: 'Ravi Mehta', phone: '98765-11111' });
    const res = await c.staff.get('/checklists');
    expect(res.status).toBe(200);
    expect(ids(res)).toEqual([second, first]);
    expect(res.body.data[0]).toMatchObject({ dogName: 'Bruno', parentName: 'Ravi Mehta', checkedCount: 2, totalCount: 3, status: 'new' });
    expect(res.body.meta).toMatchObject({ total: 2 });

    expect(ids(await c.admin.get('/checklists?search=ravi'))).toEqual([second]);
    expect(ids(await c.admin.get('/checklists?search=11111'))).toEqual([second]);
    await c.admin.patch(`/checklists/${first}`, { status: 'reviewed' });
    expect(ids(await c.admin.get('/checklists?status=new'))).toEqual([second]);
    expect(ids(await c.admin.get('/checklists?status=reviewed'))).toEqual([first]);
  });

  it('GET /:id returns the full checklist (every line) without internal fields', async () => {
    const cid = await create();
    const res = await c.staff.get(`/checklists/${cid}`);
    expect(res.status).toBe(200);
    expect(Object.keys(res.body.data).sort()).toEqual(
      [
        'checkedCount', 'createdAt', 'dogName', 'id', 'items', 'parentName', 'phone',
        'reviewedAt', 'reviewedBy', 'reviewedByName', 'status', 'totalCount', 'updatedAt',
      ].sort(),
    );
    expect(res.body.data).toMatchObject({ checkedCount: 2, totalCount: 3, reviewedByName: null });
    expect(res.body.data.items).toHaveLength(3);
    expectError(await c.admin.get('/checklists/0123456789abcdef01234567'), 404, 'NOT_FOUND', 'Checklist not found');
  });

  it('user role and anonymous cannot read', async () => {
    expectError(await c.user.get('/checklists'), 403, 'FORBIDDEN');
    expectError(await c.anonymous.get('/checklists'), 401, 'UNAUTHORIZED');
  });
});

describe('PATCH /checklists/:id (admin)', () => {
  it('marks reviewed (records who) and back to new clears it', async () => {
    const cid = await create();
    const res = await c.admin.patch(`/checklists/${cid}`, { status: 'reviewed' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: 'reviewed', reviewedBy: id('u_001'), reviewedByName: 'Kush', reviewedAt: expect.any(String) });
    const reset = await c.admin.patch(`/checklists/${cid}`, { status: 'new' });
    expect(reset.body.data).toMatchObject({ status: 'new', reviewedBy: null, reviewedByName: null, reviewedAt: null });
  });

  it('staff and anonymous cannot update; bad status -> 422', async () => {
    const cid = await create();
    expectError(await c.staff.patch(`/checklists/${cid}`, { status: 'reviewed' }), 403, 'FORBIDDEN');
    expectError(await c.anonymous.patch(`/checklists/${cid}`, { status: 'reviewed' }), 401, 'UNAUTHORIZED');
    expectError(await c.admin.patch(`/checklists/${cid}`, { status: 'archived' }), 422, 'VALIDATION_ERROR', 'Invalid status.');
  });
});
