import assert from 'node:assert/strict';
import type { NextFunction, Request, Response } from 'express';
import {
  createRateLimiter,
  redactForLog,
  securityHeadersMiddleware,
  verifyOptionalBearerToken,
  type RequestWithId,
} from '../server/hardening';

function makeMockRes() {
  const headers = new Map<string, string>();
  let statusCode = 200;
  let body: unknown = null;
  const res = {
    setHeader(k: string, v: string) {
      headers.set(k.toLowerCase(), String(v));
      return res;
    },
    getHeader(k: string) {
      return headers.get(k.toLowerCase());
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = payload;
      return res;
    },
  };
  return {
    res: res as unknown as Response,
    getStatus: () => statusCode,
    getBody: () => body,
    getHeader: (k: string) => headers.get(k.toLowerCase()),
  };
}

function runTest(name: string, fn: () => void) {
  fn();
  console.log(`  PASS: ${name}`);
}

console.log('Running smoke tests...');

runTest('securityHeadersMiddleware applies baseline headers', () => {
  const { res, getHeader } = makeMockRes();
  let nextCalled = false;
  securityHeadersMiddleware({ secure: false, headers: {} } as Request, res, (() => {
    nextCalled = true;
  }) as NextFunction);
  assert.equal(nextCalled, true);
  assert.equal(getHeader('x-content-type-options'), 'nosniff');
  assert.equal(getHeader('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.equal(getHeader('x-dns-prefetch-control'), 'off');
});

runTest('createRateLimiter enforces limit and returns 429 with Retry-After', () => {
  let limitedCount = 0;
  const limiter = createRateLimiter({ windowMs: 60_000, max: 2, keyPrefix: 'smoke' }, () => {
    limitedCount += 1;
  });
  const req = {
    headers: { 'x-forwarded-for': '203.0.113.10' },
    ip: '203.0.113.10',
    method: 'POST',
    originalUrl: '/api/ai/map-columns',
    requestId: 'req-1',
  } as unknown as RequestWithId;

  for (let i = 0; i < 2; i++) {
    const m = makeMockRes();
    let passed = false;
    limiter(req, m.res, (() => {
      passed = true;
    }) as NextFunction);
    assert.equal(passed, true);
  }
  const blocked = makeMockRes();
  let passedThird = false;
  limiter(req, blocked.res, (() => {
    passedThird = true;
  }) as NextFunction);
  assert.equal(passedThird, false);
  assert.equal(blocked.getStatus(), 429);
  assert.ok(blocked.getHeader('retry-after'));
  assert.equal(limitedCount, 1);
});

runTest('verifyOptionalBearerToken allows open mode and enforces token when configured', () => {
  const prev = process.env.API_AUTH_TOKEN;
  try {
    delete process.env.API_AUTH_TOKEN;
    const open = makeMockRes();
    let okOpen = false;
    verifyOptionalBearerToken({ headers: {} } as RequestWithId, open.res, () => {
      okOpen = true;
    });
    assert.equal(okOpen, true);

    process.env.API_AUTH_TOKEN = 'test-secret-123';
    const missing = makeMockRes();
    verifyOptionalBearerToken({ headers: {} } as RequestWithId, missing.res, () => {
      assert.fail('Should not pass without Bearer header');
    });
    assert.equal(missing.getStatus(), 401);

    const wrong = makeMockRes();
    verifyOptionalBearerToken(
      { headers: { authorization: 'Bearer wrong' } } as RequestWithId,
      wrong.res,
      () => assert.fail('Should not pass with invalid token'),
    );
    assert.equal(wrong.getStatus(), 403);

    const valid = makeMockRes();
    let okValid = false;
    verifyOptionalBearerToken(
      { headers: { authorization: 'Bearer test-secret-123' } } as RequestWithId,
      valid.res,
      () => {
        okValid = true;
      },
    );
    assert.equal(okValid, true);
  } finally {
    if (prev === undefined) delete process.env.API_AUTH_TOKEN;
    else process.env.API_AUTH_TOKEN = prev;
  }
});

runTest('redactForLog masks secrets and image data URLs', () => {
  const scrubbed = redactForLog({
    token: 'abc',
    password: 'pw',
    apiKey: 'secret-key',
    nested: { authorization: 'Bearer xyz', note: 'visible' },
    shot: 'data:image/jpeg;base64,/9j/4AAQ',
  }) as Record<string, unknown>;
  assert.equal(scrubbed.token, '[REDACTED]');
  assert.equal(scrubbed.password, '[REDACTED]');
  assert.equal(scrubbed.apiKey, '[REDACTED]');
  assert.equal((scrubbed.nested as Record<string, unknown>).authorization, '[REDACTED]');
  assert.equal((scrubbed.nested as Record<string, unknown>).note, 'visible');
  assert.ok(String(scrubbed.shot).startsWith('[ImageDataURL'));
});

console.log('All smoke tests passed.');
process.exit(0);
