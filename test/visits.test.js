const test = require("node:test");
const assert = require("node:assert/strict");
const handler = require("../api/visits");
const { createMockRes, createJsonResponse, withMockedFetch, withMockedNow } = require("./_helpers");

test("GET/POST 이외 메서드는 405를 반환한다", async () => {
  const res = createMockRes();
  await handler({ method: "PUT" }, res);
  assert.equal(res.statusCode, 405);
});

test("GET 요청은 404를 0으로 처리하고 60초 캐시를 설정한다", async () => {
  await withMockedNow("2026-06-15T03:00:00Z", async () => {
    await withMockedFetch(async (url) => {
      assert.match(url, /\/get\/.*\/visits-2026-06-15$/);
      return createJsonResponse({}, { ok: false, status: 404 });
    }, async () => {
      const res = createMockRes();
      await handler({ method: "GET" }, res);

      assert.equal(res.statusCode, 200);
      assert.equal(res.getHeader("cache-control"), "public, max-age=0, s-maxage=60");
      assert.deepEqual(res.body, { ok: true, date: "2026-06-15", count: 0 });
    });
  });
});

test("POST 요청은 hit 호출 후 no-store 캐시를 설정한다", async () => {
  await withMockedNow("2026-06-15T03:00:00Z", async () => {
    await withMockedFetch(async (url) => {
      assert.match(url, /\/hit\/.*\/visits-2026-06-15$/);
      return createJsonResponse({ value: 42 });
    }, async () => {
      const res = createMockRes();
      await handler({ method: "POST" }, res);

      assert.equal(res.statusCode, 200);
      assert.equal(res.getHeader("cache-control"), "no-store");
      assert.deepEqual(res.body, { ok: true, date: "2026-06-15", count: 42 });
    });
  });
});

test("Abacus 실패 시 502와 no-store를 반환한다", async () => {
  await withMockedFetch(async () => createJsonResponse({}, { ok: false, status: 500 }), async () => {
    const res = createMockRes();
    await handler({ method: "POST" }, res);

    assert.equal(res.statusCode, 502);
    assert.equal(res.getHeader("cache-control"), "no-store");
    assert.equal(res.body.ok, false);
  });
});

test("자정까지 60초 미만이면 남은 시간으로 GET 캐시를 제한하고, 1초 미만이면 캐시하지 않는다", async () => {
  // KST 23:59:30 -> 30초, KST 23:59:59.500 -> 0초
  for (const [now, expected] of [
    ["2026-06-15T14:59:30Z", "public, max-age=0, s-maxage=30"],
    ["2026-06-15T14:59:59.500Z", "no-store"],
  ]) {
    await withMockedNow(now, async () => {
      await withMockedFetch(async () => createJsonResponse({ value: 40 }), async () => {
        const res = createMockRes();
        await handler({ method: "GET" }, res);
        assert.equal(res.getHeader("cache-control"), expected);
      });
    });
  }
});

test("응답을 기다리는 사이 KST 자정을 넘기면 캐시하지 않는다", async () => {
  await withMockedNow("2026-06-15T14:59:58Z", async () => {
    await withMockedFetch(async () => {
      Date.now = () => Date.parse("2026-06-15T15:00:01Z");
      return createJsonResponse({ value: 40 });
    }, async () => {
      const res = createMockRes();
      await handler({ method: "GET" }, res);
      assert.equal(res.body.date, "2026-06-15");
      assert.equal(res.getHeader("cache-control"), "no-store");
    });
  });
});
