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
      assert.match(url, /\/202[67]\/KR$/);
      return createJsonResponse([{ date: "2026-08-15", localName: "광복절" }]);
    }, async () => {
      const res = createMockRes();
      await handler({ method: "GET" }, res);

      assert.equal(res.statusCode, 200);
      assert.equal(res.getHeader("cache-control"), "public, max-age=0, s-maxage=3600");
      assert.deepEqual(res.body, { ok: true, date: "2026-08-15", holiday: "광복절", next: null });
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
      assert.deepEqual(res.body, { ok: true, date: "2026-08-14", holiday: null, next: null });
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
      assert.deepEqual(res.body, {
        ok: true, date: "2026-08-14", holiday: null, next: { date: "2026-08-15", name: "광복절" },
      });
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

// KST 2026-12-17 10:00에 두 해의 목록을 받는다. 목록 대신 Error를 주면 그 해의 요청이 실패한다.
async function requestInDecember(years, now = "2026-12-17T01:00:00Z") {
  return withMockedNow(now, () => withMockedFetch(async (url) => {
    const list = years[url.match(/\/(\d{4})\/KR$/)[1]];
    if (list instanceof Error) throw list;
    return createJsonResponse(list);
  }, async () => {
    const res = createMockRes();
    await handler({ method: "GET" }, res);
    return res;
  }));
}

const christmas = { date: "2026-12-25", localName: "크리스마스" };
const newYear = { date: "2027-01-01", localName: "새해" };

test("오늘 뒤의 가장 가까운 공휴일을 날짜와 이름으로 함께 반환한다", async () => {
  const res = await requestInDecember({ 2026: [christmas, { date: "2026-10-09", localName: "한글날" }], 2027: [newYear] });
  assert.deepEqual(res.body, {
    ok: true, date: "2026-12-17", holiday: null, next: { date: "2026-12-25", name: "크리스마스" },
  });
});

test("오늘이 공휴일이면 다음 공휴일은 오늘을 빼고, 올해 남은 것이 없으면 다음 해에서 찾는다", async () => {
  const res = await requestInDecember({ 2026: [christmas], 2027: [newYear] }, "2026-12-25T01:00:00Z");
  assert.deepEqual(res.body, {
    ok: true, date: "2026-12-25", holiday: "크리스마스", next: { date: "2027-01-01", name: "새해" },
  });
});

test("다음 해 목록을 못 받아도 오늘 안내와 올해 안의 다음 공휴일은 나온다", async () => {
  const res = await requestInDecember({ 2026: [christmas], 2027: new Error("timeout") });
  assert.equal(res.statusCode, 200);
  assert.equal(res.getHeader("cache-control"), "public, max-age=0, s-maxage=3600");
  assert.deepEqual(res.body.next, { date: "2026-12-25", name: "크리스마스" });
});

test("다음 해 목록을 못 받아 다음 공휴일을 모르면 next 없이 오늘 안내만 내고 캐시하지 않는다", async () => {
  const res = await requestInDecember({ 2026: [christmas], 2027: new Error("timeout") }, "2026-12-25T01:00:00Z");
  assert.equal(res.statusCode, 200);
  assert.equal(res.getHeader("cache-control"), "no-store");
  assert.deepEqual(res.body, { ok: true, date: "2026-12-25", holiday: "크리스마스", next: null, nextUnknown: true });
});

test("올해 남은 공휴일이 없는데 다음 해 목록이 503이면 다음 공휴일을 모른다고 알린다", async () => {
  await withMockedNow("2026-12-28T01:00:00Z", () => withMockedFetch(async (url) => (
    url.includes("/2027/") ? createJsonResponse({}, { ok: false, status: 503 }) : createJsonResponse([christmas])
  ), async () => {
    const res = createMockRes();
    await handler({ method: "GET" }, res);
    assert.deepEqual(res.body, { ok: true, date: "2026-12-28", holiday: null, next: null, nextUnknown: true });
  }));
});

// Nager.Date는 대체공휴일이 생긴 공휴일을 대체된 날짜로만 준다.
for (const [today, listed, name, holiday, next] of [
  ["2027-12-20", "2027-12-27", "크리스마스", null, { date: "2027-12-25", name: "크리스마스" }],
  ["2027-12-25", "2027-12-27", "크리스마스", "크리스마스", { date: "2027-12-27", name: "크리스마스 대체공휴일" }],
  ["2027-12-27", "2027-12-27", "크리스마스", "크리스마스 대체공휴일", { date: "2028-01-01", name: "새해" }],
  ["2027-07-12", "2027-07-19", "제헌절", null, { date: "2027-07-17", name: "제헌절" }],
  ["2026-02-27", "2026-03-02", "3·1절", null, { date: "2026-03-01", name: "3·1절" }],
  ["2027-04-30", "2027-05-03", "노동절", null, { date: "2027-05-01", name: "노동절" }],
  ["2029-05-04", "2029-05-07", "어린이날", null, { date: "2029-05-05", name: "어린이날" }],
  ["2027-08-14", "2027-08-16", "광복절", null, { date: "2027-08-15", name: "광복절" }],
  ["2027-10-02", "2027-10-04", "개천절", null, { date: "2027-10-03", name: "개천절" }],
  ["2027-10-08", "2027-10-11", "한글날", null, { date: "2027-10-09", name: "한글날" }],
]) {
  test(`${name}이 ${listed}로 대체되면 원래 날짜와 대체공휴일을 구분한다 (오늘 ${today})`, async () => {
    const year = Number(today.slice(0, 4));
    const res = await requestInDecember({
      [year]: [{ date: listed, localName: name }],
      [year + 1]: [{ date: `${year + 1}-01-01`, localName: "새해" }],
    }, `${today}T01:00:00Z`);
    assert.deepEqual(res.body, { ok: true, date: today, holiday, next });
  });
}

test("음력 공휴일과 원래 날짜로 온 공휴일은 그대로 둔다", async () => {
  for (const [today, holiday] of [
    ["2027-02-09", "설날"], ["2027-09-16", "추석"], ["2025-05-06", "부처님 오신 날"], ["2025-05-05", "어린이날"],
  ]) {
    const year = Number(today.slice(0, 4));
    const res = await requestInDecember({
      [year]: [{ date: today, localName: holiday }],
      [year + 1]: [{ date: `${year + 1}-01-01`, localName: "새해" }],
    }, `${today}T01:00:00Z`);
    assert.equal(res.body.holiday, holiday);
    assert.deepEqual(res.body.next, { date: `${year + 1}-01-01`, name: "새해" });
  }
});
