// A pot is a subset of its account (`potOf`): its own rows make its balance, and its parent's
// statements cover its days too, so quiet days after its last row are not gaps. Invented data only.

import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp, type App } from '../src/server/app';
import { loadConfig } from '../src/server/config';
import { accountCoverage, coveredIntervals, missingDays } from '../src/server/analytics/coverage';
import { transactionId } from '../src/server/ids';
import { Store } from '../src/server/store';
import type { Account, Transaction } from '../src/shared/schema';

const stamp = '2026-01-01T00:00:00+00:00';
const acct = (id: string, type: Account['type'], extra: Partial<Account> = {}): Account => ({
  id,
  name: id,
  type,
  currency: 'GBP',
  status: 'open',
  aliases: [],
  includeInNetWorth: true,
  createdAt: stamp,
  updatedAt: stamp,
  ...extra,
});
let n = 0;
const tx = (accountId: string, date: string, amount: number, extra: Partial<Transaction> = {}): Transaction => ({
  id: transactionId(accountId, date, amount, 'MOVE', n++),
  accountId,
  date,
  amount,
  currency: 'GBP',
  description: 'MOVE',
  source: {},
  ...extra,
});

describe('a pot is a subset of its account', () => {
  let dir: string;
  let store: Store;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'finance-pots-'));
    store = await Store.open(path.join(dir, 'data'));
    await store.setAccounts([
      acct('example-current', 'current'),
      acct('example-pot', 'savings', { potOf: 'example-current', includeInNetWorth: false, openedOn: '2026-02-01' }),
      acct('example-other', 'savings', { openedOn: '2026-02-01' }),
    ]);
    await store.addTransactions(
      [
        tx('example-pot', '2026-02-10', -25, { description: 'Pot transfer' }),
        tx('example-other', '2026-02-10', -25, { description: 'Pot transfer' }),
        tx('example-current', '2026-02-10', 25, { description: 'Pot transfer' }),
      ],
      'test',
    );
    // The current account's statement covers January to March; the pot has no statement of its own.
    (store as unknown as { state: { imports: unknown[] } }).state.imports.push({
      id: 'imp_1',
      sections: [{ accountId: 'example-current', from: '2026-01-01', to: '2026-03-31' }],
    });
  });
  afterEach(async () => {
    store.stopWatching();
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });

  it("covers the pot's days with its parent's statement, cut to the pot's own life", () => {
    expect(coveredIntervals(store, store.account('example-pot')!)).toEqual([{ from: '2026-02-01', to: '2026-03-31' }]);
    expect(missingDays(store, store.account('example-pot')!, '2026-02-01', '2026-03-31')).toEqual([]);
    // Its source is its parent's: the coverage grid does not call it transaction-only.
    expect(accountCoverage(store, store.account('example-pot')!).source).toBe('imports');
  });

  it('leaves an account without a parent showing its quiet days as gaps', () => {
    expect(missingDays(store, store.account('example-other')!, '2026-02-01', '2026-03-31').map((g) => [g.from, g.to])).toEqual([
      ['2026-02-01', '2026-02-09'],
      ['2026-02-11', '2026-03-31'],
    ]);
  });

  it("clips to a closed pot's life", async () => {
    await store.updateAccount('example-pot', (a) => ({ ...a, closedOn: '2026-02-20', status: 'closed' }));
    expect(coveredIntervals(store, store.account('example-pot')!)).toEqual([{ from: '2026-02-01', to: '2026-02-20' }]);
    expect(missingDays(store, store.account('example-pot')!, '2026-02-01', '2026-03-31')).toEqual([]);
  });
});

describe('setting potOf through the API', () => {
  let dir: string;
  let app: App;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'finance-pots-api-'));
    const config = loadConfig({ FINANCE_DATA_DIR: path.join(dir, 'data'), FINANCE_WORK_DIR: path.join(dir, 'work'), FINANCE_WATCH: '0' });
    config.webDist = path.join(dir, 'no-web');
    app = await createApp(config, { version: 'test', env: {}, inbox: false });
  });
  afterEach(async () => {
    await app.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  const send = (method: string, p: string, body: object) =>
    app.app.request(`http://localhost/api${p}`, {
      method,
      headers: { host: 'localhost', 'x-finance-csrf': '1', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('makes a pot inside an account, and refuses a pot inside a pot', async () => {
    expect((await send('POST', '/accounts', { id: 'example-current', name: 'Example Current', type: 'current' })).status).toBe(201);
    const pot = await send('POST', '/accounts', { id: 'example-pot', name: 'Example Pot', type: 'savings', potOf: 'example-current' });
    expect(pot.status).toBe(201);
    expect(await pot.json()).toMatchObject({ potOf: 'example-current' });
    const inPot = await send('POST', '/accounts', { id: 'example-nested', name: 'Example Nested', type: 'savings', potOf: 'example-pot' });
    expect(inPot.status).toBe(400);
    expect(((await inPot.json()) as { error?: string }).error).toMatch(/is itself a pot/);
    const unknown = await send('POST', '/accounts', { id: 'example-lost', name: 'Example Lost', type: 'savings', potOf: 'no-such-account' });
    expect(unknown.status).toBe(400);
  });

  it('clears potOf with null and refuses a parent while a pot is inside it', async () => {
    await send('POST', '/accounts', { id: 'example-current', name: 'Example Current', type: 'current' });
    await send('POST', '/accounts', { id: 'example-pot', name: 'Example Pot', type: 'savings', potOf: 'example-current' });
    const parent = await send('DELETE', '/accounts/example-current', {});
    expect(parent.status).toBe(409);
    expect(((await parent.json()) as { error?: string }).error).toMatch(/Example Pot \(pot inside it\)/);
    const cleared = await send('PATCH', '/accounts/example-pot', { potOf: null });
    expect(cleared.status).toBe(200);
    expect(await cleared.json()).not.toHaveProperty('potOf');
    expect((await send('DELETE', '/accounts/example-current', {})).status).toBe(200);
  });

  it('refuses a pot inside itself or an account with pots inside it', async () => {
    await send('POST', '/accounts', { id: 'example-current', name: 'Example Current', type: 'current' });
    await send('POST', '/accounts', { id: 'example-pot', name: 'Example Pot', type: 'savings', potOf: 'example-current' });
    await send('POST', '/accounts', { id: 'example-solo', name: 'Example Solo', type: 'savings' });
    expect((await send('PATCH', '/accounts/example-solo', { potOf: 'example-solo' })).status).toBe(400);
    expect((await send('PATCH', '/accounts/example-current', { potOf: 'example-solo' })).status).toBe(400);
  });
});
