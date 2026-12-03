import { describe, expect, it } from 'vitest';
import { createFallbackClient } from '../../src/jira/fallback';
import { createFakeJira } from '../fixtures/fake-jira';

const err = (kind: 'network' | 'unauthorized' | 'forbidden') =>
  ({ kind, message: kind, attempts: 1 }) as never;

describe('createFallbackClient', () => {
  it('uses the user while it works', async () => {
    const user = createFakeJira();
    const app = createFakeJira();
    user.routes.set('/rest/api/3/myself', { who: 'user' });
    app.routes.set('/rest/api/3/myself', { who: 'app' });
    const c = createFallbackClient(user, app);
    expect(await c.get('/rest/api/3/myself')).toMatchObject({ ok: true, data: { who: 'user' } });
    expect(c.mode()).toBe('user');
  });

  it.each(['network', 'unauthorized'] as const)(
    'switches to the app for good after the user fails with %s',
    async (kind) => {
      const user = createFakeJira();
      const app = createFakeJira();
      user.failNext(err(kind), 99);
      app.routes.set('/rest/api/3/myself', { who: 'app' });
      const c = createFallbackClient(user, app);
      expect(await c.get('/rest/api/3/myself')).toMatchObject({ ok: true, data: { who: 'app' } });
      expect(c.mode()).toBe('app');
      await c.get('/rest/api/3/myself');
      expect(user.stats().requests).toBe(1); // not asked again
    },
  );

  it('does not switch on a permission answer: the user was reached and may not see it', async () => {
    const user = createFakeJira();
    const app = createFakeJira();
    user.failNext(err('forbidden'), 99);
    const c = createFallbackClient(user, app);
    expect(await c.get('/rest/api/3/issue/X-1')).toMatchObject({
      ok: false,
      error: { kind: 'forbidden' },
    });
    expect(c.mode()).toBe('user');
    expect(app.stats().requests).toBe(0);
  });

  it('covers writes and sums the request counts', async () => {
    const user = createFakeJira();
    const app = createFakeJira();
    user.failNext(err('network'), 99);
    const c = createFallbackClient(user, app);
    await c.post('/rest/api/3/issue/1/comment', { body: {} });
    expect(app.stats().requests).toBe(1);
    expect(c.stats().requests).toBe(2);
  });
});
