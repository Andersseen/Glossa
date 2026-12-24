import { createApp, toWebHandler } from 'h3';

import {
  getCmsRuntime,
  getPasswordAuthAdapter,
  type GlossaCmsRuntime,
} from '../cms/runtime';
import { syncGlossaSchema } from '../cms/schema';
import signinHandler from '../routes/api/auth/signin.post';
import {
  createLocalD1,
  TEST_AUTH_SECRET,
  type LocalD1,
} from '../testing/local-d1';

const PASSWORD = 'correct-password';
const MINUTE = 60_000;

/** Through the real sign-in route, against the D1 engine Wrangler runs locally. */
// Some tests make dozens of round trips to the local D1 engine, hence the longer timeout.
describe('password sign-in limits', { timeout: 30_000 }, () => {
  let d1: LocalD1;
  let cms: GlossaCmsRuntime;
  let nextIp = 1;

  beforeAll(async () => {
    d1 = await createLocalD1();
    await syncGlossaSchema(d1.db);
    cms = await getCmsRuntime({ DB: d1.db, AUTH_SECRET: TEST_AUTH_SECRET });
  });

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  afterAll(() => d1.dispose());

  async function createUser(email: string): Promise<void> {
    const created = await getPasswordAuthAdapter(cms).createUser({
      email,
      password: PASSWORD,
    });
    expect(created.ok).toBe(true);
  }

  const freshIp = () => `203.0.113.${nextIp++}`;

  async function signIn(email: string, password: string, ip = freshIp()) {
    const app = createApp({
      onRequest: (event) => {
        event.context['cloudflare'] = {
          env: { DB: d1.db, AUTH_SECRET: TEST_AUTH_SECRET },
        };
      },
    });
    app.use(signinHandler);
    const response = await toWebHandler(app)(
      new Request('https://glossa.test/api/auth/signin', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
        body: JSON.stringify({ email, password }),
      }),
    );
    return {
      status: response.status,
      retryAfter: response.headers.get('retry-after'),
      body: await response.json(),
    };
  }

  const statuses = (responses: { status: number }[]) =>
    responses.map(({ status }) => status);

  async function fail(times: number, email: string, ip?: string) {
    const responses = [];
    for (let n = 0; n < times; n += 1) {
      responses.push(await signIn(email, 'wrong-password', ip));
    }
    return responses;
  }

  it('makes an account wait 15 minutes after 5 wrong passwords, from any address', async () => {
    await createUser('account@example.com');

    expect(statuses(await fail(5, 'account@example.com'))).toEqual([
      401, 401, 401, 401, 401,
    ]);
    const blocked = await signIn(' Account@Example.com ', PASSWORD);

    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('TOO_MANY_ATTEMPTS');
    expect(Number(blocked.retryAfter)).toBeGreaterThan(14 * 60);
    expect(Number(blocked.retryAfter)).toBeLessThanOrEqual(15 * 60);

    vi.advanceTimersByTime(14 * MINUTE);
    expect((await signIn('account@example.com', PASSWORD)).status).toBe(429);
    vi.advanceTimersByTime(1 * MINUTE);
    expect((await signIn('account@example.com', PASSWORD)).status).toBe(200);
  });

  it('starts counting again after a correct password', async () => {
    await createUser('reset@example.com');

    await fail(4, 'reset@example.com');
    expect((await signIn('reset@example.com', PASSWORD)).status).toBe(200);
    await fail(4, 'reset@example.com');
    expect((await signIn('reset@example.com', PASSWORD)).status).toBe(200);
  });

  it('gives the same answers for an email that has no account', async () => {
    const responses = await fail(6, 'nobody@example.com');

    expect(statuses(responses)).toEqual([401, 401, 401, 401, 401, 429]);
  });

  it('makes an address wait after 20 wrong passwords across accounts', async () => {
    await createUser('neighbour@example.com');
    const ip = freshIp();

    for (let n = 0; n < 20; n += 1) {
      expect((await signIn(`guess${n}@example.com`, 'x', ip)).status).toBe(401);
    }

    expect((await signIn('neighbour@example.com', PASSWORD, ip)).status).toBe(
      429,
    );
    expect((await signIn('neighbour@example.com', PASSWORD)).status).toBe(200);
  });

  it('treats one IPv6 network as one address', async () => {
    for (let n = 0; n < 20; n += 1) {
      await signIn(`v6-${n}@example.com`, 'x', `2001:db8:1:2::${n + 1}`);
    }

    expect(
      (await signIn('v6@example.com', 'x', '2001:db8:1:2:ffff::1')).status,
    ).toBe(429);
    expect(
      (await signIn('v6@example.com', 'x', '2001:db8:1:3::1')).status,
    ).toBe(401);
  });

  it('does not count correct passwords against an address', async () => {
    await createUser('office@example.com');
    const ip = freshIp();

    for (let n = 0; n < 25; n += 1) {
      expect((await signIn('office@example.com', PASSWORD, ip)).status).toBe(
        200,
      );
    }
  });

  it('lets no more than 5 guesses through when they arrive at once', async () => {
    await createUser('burst@example.com');

    const responses = await Promise.all(
      Array.from({ length: 15 }, () => signIn('burst@example.com', 'wrong')),
    );

    expect(responses.filter(({ status }) => status === 401)).toHaveLength(5);
    expect(responses.filter(({ status }) => status === 429)).toHaveLength(10);
  });

  it('stores neither the email nor the address, and forgets old attempts', async () => {
    const stored = async () =>
      JSON.stringify(await cms.find({ collection: 'signin_attempts' }));
    await signIn('private@example.com', 'x', '198.51.100.7');

    expect(await stored()).not.toMatch(/private|198\.51/);
    vi.advanceTimersByTime(60 * MINUTE);
    for (let n = 0; n < 5; n += 1) await signIn(`new${n}@example.com`, 'x');

    expect(await cms.count({ collection: 'signin_attempts' })).toBe(10);
  });
});
