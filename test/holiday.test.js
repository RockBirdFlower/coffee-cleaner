const test = require("node:test");
const assert = require("node:assert/strict");
const handler = require("../api/holiday");
const { createMockRes, createJsonResponse, withMockedFetch, withMockedNow } = require("./_helpers");

test("GET 이외 메서드는 405를 반환한다", async () => {
  const res = createMockRes();
  await handler({ method: "POST" }, res);
  assert.equal(res.statusCode, 405);
});

test("오늘이 공휴일이면 localName을 반환하고 자정 전 1시간 이상 남았을 때 s-maxage=3600을 설정한다", async () => {
  // KST 2026-08-15 10:00:00
  await withMockedNow("2026-08-15T01:00:00Z", async () => {
    await withMockedFetch(async (url) => {
      assert.match(url, /\/2026\/KR$/);
      return createJsonResponse([{ date: "2026-08-15", localName: "광복절" }]);
    }, async () => {
      const res = createMockRes();
      await handler({ method: "GET" }, res);

      assert.equal(res.statusCode, 200);
      assert.equal(res.getHeader("cache-control"), "public, max-age=0, s-maxage=3600");
      assert.deepEqual(res.body, { ok: true, date: "2026-08-15", holiday: "광복절" });
    });
  });
});

test("자정까지 1시간 미만이면 남은 시간으로 s-maxage를 제한해 자정을 넘기지 않는다", async () => {
  // KST 2026-08-14 23:40:00 -> 자정까지 1200초
  await withMockedNow("2026-08-14T14:40:00Z", async () => {
    await withMockedFetch(async () => createJsonResponse([]), async () => {
      const res = createMockRes();
      await handler({ method: "GET" }, res);

      assert.equal(res.statusCode, 200);
      assert.equal(res.getHeader("cache-control"), "public, max-age=0, s-maxage=1200");
      assert.deepEqual(res.body, { ok: true, date: "2026-08-14", holiday: null });
    });
  });

  // KST 2026-08-14 23:59:50 -> 자정까지 10초
  await withMockedNow("2026-08-14T14:59:50Z", async () => {
    await withMockedFetch(async () => createJsonResponse([]), async () => {
      const res = createMockRes();
      await handler({ method: "GET" }, res);

      assert.equal(res.statusCode, 200);
      assert.equal(res.getHeader("cache-control"), "public, max-age=0, s-maxage=10");
    });
  });

  // KST 2026-08-14 23:59:58.999 -> 자정까지 1.001초는 1초로 내림
  await withMockedNow("2026-08-14T14:59:58.999Z", async () => {
    await withMockedFetch(async () => createJsonResponse([]), async () => {
      const res = createMockRes();
      await handler({ method: "GET" }, res);

      assert.equal(res.statusCode, 200);
      assert.equal(res.getHeader("cache-control"), "public, max-age=0, s-maxage=1");
    });
  });

  // KST 2026-08-14 23:59:59.500 -> 자정까지 1초 미만이면 캐시하지 않는다
  await withMockedNow("2026-08-14T14:59:59.500Z", async () => {
    await withMockedFetch(async () => createJsonResponse([]), async () => {
      const res = createMockRes();
      await handler({ method: "GET" }, res);

      assert.equal(res.statusCode, 200);
      assert.equal(res.getHeader("cache-control"), "no-store");
    });
  });
});

test("응답을 기다리는 사이 KST 자정을 넘기면 캐시하지 않는다", async () => {
  // KST 2026-08-14 23:59:58에 요청
  await withMockedNow("2026-08-14T14:59:58Z", async () => {
    await withMockedFetch(async () => {
      // KST 2026-08-15 00:00:01에 응답. withMockedNow가 끝날 때 Date.now를 되돌린다.
      Date.now = () => Date.parse("2026-08-14T15:00:01Z");
      return createJsonResponse([{ date: "2026-08-15", localName: "광복절" }]);
    }, async () => {
      const res = createMockRes();
      await handler({ method: "GET" }, res);

      assert.equal(res.statusCode, 200);
      assert.equal(res.getHeader("cache-control"), "no-store");
      assert.deepEqual(res.body, { ok: true, date: "2026-08-14", holiday: null });
    });
  });
});

test("외부 API 실패 시 502와 no-store를 반환한다", async () => {
  await withMockedFetch(async () => createJsonResponse({}, { ok: false, status: 500 }), async () => {
    const res = createMockRes();
    await handler({ method: "GET" }, res);

    assert.equal(res.statusCode, 502);
    assert.equal(res.getHeader("cache-control"), "no-store");
    assert.equal(res.body.ok, false);
  });
});
