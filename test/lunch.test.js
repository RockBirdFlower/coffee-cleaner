const test = require("node:test");
const assert = require("node:assert/strict");
const handler = require("../api/lunch");
const { createMockRes, createTextResponse, withMockedFetch, withMockedNow } = require("./_helpers");

test("GET 이외 메서드는 405를 반환한다", async () => {
  const res = createMockRes();
  await handler({ method: "POST" }, res);
  assert.equal(res.statusCode, 405);
  assert.equal(res.body.ok, false);
});

test("og:image 메타 태그 추출, 속성 순서 변형, twitter:image 폴백, http→https 보정 및 img_xl 업그레이드를 처리한다", async () => {
  const htmlByUrl = {
    "https://pf.kakao.com/_nkwxeG": `
      <html><head>
        <meta property="og:title" content="디테크 오늘 메뉴">
        <meta content="맛있는 점심" property="og:description">
        <meta content="http://k.kakaocdn.net/dn/abc/img_m.jpg?a=1&amp;b=2" property="og:image">
      </head></html>
    `,
    "https://pf.kakao.com/_eAqyxj": `
      <html><head>
        <meta name='twitter:image' content='https://k.kakaocdn.net/dn/xyz/img_xl.jpg'>
      </head></html>
    `,
  };

  // KST 11:30 (10~13시 구간 -> s-maxage=180)
  await withMockedNow("2026-06-15T02:30:00Z", async () => {
    await withMockedFetch(async (url) => createTextResponse(htmlByUrl[url]), async () => {
      const res = createMockRes();
      await handler({ method: "GET" }, res);

      assert.equal(res.statusCode, 200);
      assert.equal(res.getHeader("cache-control"), "public, max-age=0, s-maxage=180");
      assert.equal(res.body.ok, true);
      assert.equal(res.body.items.length, 2);

      const [dtech, cookingtree] = res.body.items;
      assert.equal(dtech.id, "dtech");
      assert.equal(dtech.title, "디테크 오늘 메뉴");
      assert.equal(dtech.description, "맛있는 점심");
      assert.equal(dtech.imageUrl, "https://k.kakaocdn.net/dn/abc/img_xl.jpg");
      assert.equal(dtech.fallbackImageUrl, "https://k.kakaocdn.net/dn/abc/img_m.jpg?a=1&b=2");

      assert.equal(cookingtree.id, "cookingtree");
      assert.equal(cookingtree.title, "쿠킹트리 구내식당");
      assert.equal(cookingtree.description, "채널 프로필 이미지");
      assert.equal(cookingtree.imageUrl, "https://k.kakaocdn.net/dn/xyz/img_xl.jpg");
      assert.equal(cookingtree.fallbackImageUrl, "");
    });
  });
});

test("10~13시 외 시간대에는 s-maxage=900 캐시를 설정한다", async () => {
  const html = '<meta property="og:image" content="https://k.kakaocdn.net/dn/a/img_xl.jpg">';

  // KST 13:00
  await withMockedNow("2026-06-15T04:00:00Z", async () => {
    await withMockedFetch(async () => createTextResponse(html), async () => {
      const res = createMockRes();
      await handler({ method: "GET" }, res);
      assert.equal(res.statusCode, 200);
      assert.equal(res.getHeader("cache-control"), "public, max-age=0, s-maxage=900");
    });
  });
});

test("위험하거나 유효하지 않은 이미지 URL은 무시하고 오류 항목으로 처리하며 no-store를 반환한다", async () => {
  const htmlByUrl = {
    "https://pf.kakao.com/_nkwxeG": '<meta property="og:image" content="javascript:alert(1)">',
    "https://pf.kakao.com/_eAqyxj": '<meta property="og:image" content="https://k.kakaocdn.net/dn/ok/img_xl.jpg">',
  };

  await withMockedFetch(async (url) => createTextResponse(htmlByUrl[url]), async () => {
    const res = createMockRes();
    await handler({ method: "GET" }, res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.getHeader("cache-control"), "no-store");
    assert.equal(res.body.items[0].error, true);
    assert.equal(res.body.items[1].error, undefined);
    assert.equal(res.body.items[1].imageUrl, "https://k.kakaocdn.net/dn/ok/img_xl.jpg");
  });
});

test("카카오 채널 응답 실패 시 해당 식당만 error로 표시하고 no-store를 반환한다", async () => {
  await withMockedFetch(async (url) => {
    if (url.includes("_nkwxeG")) return createTextResponse("fail", { ok: false, status: 503 });
    return createTextResponse('<meta property="og:image" content="https://k.kakaocdn.net/dn/ok/img_xl.jpg">');
  }, async () => {
    const res = createMockRes();
    await handler({ method: "GET" }, res);

    assert.equal(res.statusCode, 200);
    assert.equal(res.getHeader("cache-control"), "no-store");
    assert.equal(res.body.items[0].error, true);
    assert.equal(res.body.items[0].message, "메뉴 이미지를 가져오지 못했습니다.");
    assert.equal(res.body.items[1].error, undefined);
  });
});
