const test = require("node:test");
const assert = require("node:assert/strict");
const handler = require("../api/weather");
const { createMockRes, createJsonResponse, withMockedFetch, withMockedNow } = require("./_helpers");

function makeWeatherPayload(currentHour) {
  const pad = (h) => String(h).padStart(2, "0");
  const hours = Array.from({ length: 24 }, (_, h) => `2026-06-15T${pad(h)}:00`);
  const temps = Array.from({ length: 24 }, (_, h) => 15 + h * 0.4);
  const codes = Array.from({ length: 24 }, () => 0);
  const rain = Array.from({ length: 24 }, () => 10);
  codes[12] = 61; // 비
  codes[18] = 2; // 구름 조금
  rain[11] = 20;
  rain[12] = 65;
  rain[13] = 40;
  rain[16] = 35;
  rain[18] = 50;
  rain[19] = 15;

  return {
    current: {
      time: `2026-06-15T${pad(currentHour)}:00`,
      temperature_2m: 21.6,
      weather_code: 0,
    },
    hourly: {
      time: hours,
      temperature_2m: temps,
      weather_code: codes,
      precipitation_probability: rain,
    },
    daily: {
      temperature_2m_max: [27.4],
      temperature_2m_min: [14.2],
    },
  };
}

test("GET 이외 메서드는 405를 반환한다", async () => {
  const res = createMockRes();
  await handler({ method: "POST" }, res);
  assert.equal(res.statusCode, 405);
});

test("점심 전(10시)에는 12시·18시 예보, 점심 강수 확률, 미세먼지 등급을 함께 반환한다", async () => {
  await withMockedFetch(async (url) => {
    if (url.includes("air-quality")) {
      // pm10=40(보통), pm2_5=40(나쁨) -> 더 나쁜 쪽 '나쁨'
      return createJsonResponse({ current: { pm10: 40, pm2_5: 40 } });
    }
    return createJsonResponse(makeWeatherPayload(10));
  }, async () => {
    const res = createMockRes();
    await handler({ method: "GET" }, res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.location, "과천");
    assert.deepEqual(res.body.now, { temperature: 22, text: "맑음", icon: "sun" });
    assert.deepEqual(res.body.lunch, { temperature: 20, text: "비", icon: "rain" });
    assert.deepEqual(res.body.evening, { temperature: 22, text: "구름 조금", icon: "cloud-sun" });
    assert.deepEqual(res.body.range, { high: 27, low: 14 });
    assert.deepEqual(res.body.rain, { label: "점심", chance: 65 });
    assert.equal(res.body.dust, "나쁨");
  });
});

test("오후(14시)에는 12시 예보를 생략하고 퇴근까지 강수 확률을 계산하며 미세먼지 실패를 허용한다", async () => {
  await withMockedFetch(async (url) => {
    if (url.includes("air-quality")) {
      return createJsonResponse({}, { ok: false, status: 503 });
    }
    return createJsonResponse(makeWeatherPayload(14));
  }, async () => {
    const res = createMockRes();
    await handler({ method: "GET" }, res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.lunch, undefined);
    assert.deepEqual(res.body.evening, { temperature: 22, text: "구름 조금", icon: "cloud-sun" });
    assert.deepEqual(res.body.rain, { label: "오후", chance: 50 });
    assert.equal(res.body.dust, undefined);
  });
});

test("퇴근 후(19시)에는 12시·18시 예보를 모두 생략하고 '지금' 강수 확률을 반환한다", async () => {
  await withMockedFetch(async (url) => {
    if (url.includes("air-quality")) {
      return createJsonResponse({ current: { pm10: 20, pm2_5: 10 } });
    }
    return createJsonResponse(makeWeatherPayload(19));
  }, async () => {
    const res = createMockRes();
    await handler({ method: "GET" }, res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.body.lunch, undefined);
    assert.equal(res.body.evening, undefined);
    assert.deepEqual(res.body.rain, { label: "지금", chance: 15 });
    assert.equal(res.body.dust, "좋음");
  });
});

test("날씨 API 실패 시 502와 no-store를 반환한다", async () => {
  await withMockedFetch(async () => createJsonResponse({}, { ok: false, status: 500 }), async () => {
    const res = createMockRes();
    await handler({ method: "GET" }, res);

    assert.equal(res.statusCode, 502);
    assert.equal(res.getHeader("cache-control"), "no-store");
    assert.equal(res.body.ok, false);
  });
});

async function weatherCacheControl(isoString, respondAt) {
  return withMockedNow(isoString, () =>
    withMockedFetch(async (url) => {
      // withMockedNow가 끝날 때 Date.now를 되돌린다.
      if (respondAt) Date.now = () => Date.parse(respondAt);
      if (url.includes("air-quality")) return createJsonResponse({});
      return createJsonResponse(makeWeatherPayload(10));
    }, async () => {
      const res = createMockRes();
      await handler({ method: "GET" }, res);
      assert.equal(res.statusCode, 200);
      return res.getHeader("cache-control");
    })
  );
}

test("캐시와 재검증 중 재사용 시간은 KST 자정을 넘기지 않는다", async () => {
  const cached = (maxAge, staleAge) => `public, max-age=0, s-maxage=${maxAge}, stale-while-revalidate=${staleAge}`;
  // KST 2026-06-15 10:00
  assert.equal(await weatherCacheControl("2026-06-15T01:00:00Z"), cached(600, 300));
  // 자정까지 700초, 10초, 1초 미만
  assert.equal(await weatherCacheControl("2026-06-15T14:48:20Z"), cached(600, 100));
  assert.equal(await weatherCacheControl("2026-06-15T14:59:50Z"), cached(10, 0));
  assert.equal(await weatherCacheControl("2026-06-15T14:59:59.500Z"), "no-store");
});

test("응답을 기다리는 사이 KST 자정을 넘기면 날씨를 캐시하지 않는다", async () => {
  assert.equal(await weatherCacheControl("2026-06-15T14:59:58Z", "2026-06-15T15:00:01Z"), "no-store");
});
