const test = require("node:test");
const assert = require("node:assert/strict");
const handler = require("../api/likes");
const { createMockRes, createJsonResponse, withMockedFetch, withMockedNow } = require("./_helpers");

test("GET/POST 이외 메서드는 405를 반환한다", async () => {
  const res = createMockRes();
  await handler({ method: "DELETE" }, res);
  assert.equal(res.statusCode, 405);
});

test("GET 요청은 Abacus 404를 0으로 처리하고 15초 캐시를 설정한다", async () => {
  await withMockedNow("2026-06-15T03:00:00Z", async () => {
    await withMockedFetch(async (url) => {
      if (url.includes("/get/") && url.includes("dtech-2026-06-15")) {
        return createJsonResponse({ value: 7 });
      }
      if (url.includes("/get/") && url.includes("cookingtree-2026-06-15")) {
        return createJsonResponse({}, { ok: false, status: 404 });
      }
      throw new Error(`unexpected url: ${url}`);
    }, async () => {
      const res = createMockRes();
      await handler({ method: "GET" }, res);

      assert.equal(res.statusCode, 200);
      assert.equal(res.getHeader("cache-control"), "public, max-age=0, s-maxage=15");
      assert.deepEqual(res.body, {
        ok: true,
        date: "2026-06-15",
        counts: { dtech: 7, cookingtree: 0 },
      });
    });
  });
});

test("POST 요청에 알 수 없는 식당 ID나 깨진 JSON이 오면 400을 반환한다", async () => {
  const res1 = createMockRes();
  await handler({ method: "POST", body: { id: "unknown" } }, res1);
  assert.equal(res1.statusCode, 400);

  const res2 = createMockRes();
  await handler({ method: "POST", body: "{invalid-json" }, res2);
  assert.equal(res2.statusCode, 400);
});

test("POST 요청은 대상 식당은 hit, 나머지는 get 호출하며 다른 식당 조회 실패는 허용한다", async () => {
  const calls = [];
  await withMockedNow("2026-06-15T03:00:00Z", async () => {
    await withMockedFetch(async (url) => {
      calls.push(url);
      if (url.includes("/hit/") && url.includes("dtech-2026-06-15")) {
        return createJsonResponse({ value: 8 });
      }
      // 다른 식당 get 실패
      return createJsonResponse({}, { ok: false, status: 500 });
    }, async () => {
      const res = createMockRes();
      await handler({ method: "POST", body: JSON.stringify({ id: "dtech" }) }, res);

      assert.equal(res.statusCode, 200);
      assert.equal(res.getHeader("cache-control"), "no-store");
      assert.deepEqual(res.body, {
        ok: true,
        date: "2026-06-15",
        counts: { dtech: 8 },
      });
      assert.equal(calls.length, 2);
    });
  });
});

test("POST 대상 식당 hit이 실패하면 502를 반환한다", async () => {
  await withMockedFetch(async () => createJsonResponse({}, { ok: false, status: 500 }), async () => {
    const res = createMockRes();
    await handler({ method: "POST", body: { id: "dtech" } }, res);

    assert.equal(res.statusCode, 502);
    assert.equal(res.getHeader("cache-control"), "no-store");
    assert.equal(res.body.ok, false);
  });
});

// 요청 시각 start에 받은 GET을 end 시각에 응답할 때의 Cache-Control
async function cacheControlAt(start, end = start) {
  return withMockedNow(start, () =>
    withMockedFetch(async () => {
      Date.now = () => Date.parse(end);
      return createJsonResponse({ value: 40 });
    }, async () => {
      const res = createMockRes();
      await handler({ method: "GET" }, res);
      return res.getHeader("cache-control");
    })
  );
}

test("GET 캐시는 서울 자정을 넘기지 않는다", async () => {
  assert.equal(await cacheControlAt("2026-06-15T14:59:50Z"), "public, max-age=0, s-maxage=10");
  assert.equal(await cacheControlAt("2026-06-15T14:59:59.500Z"), "no-store");
  assert.equal(await cacheControlAt("2026-06-15T14:59:58Z", "2026-06-15T15:00:01Z"), "no-store");
});
