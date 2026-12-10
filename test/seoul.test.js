const test = require("node:test");
const assert = require("node:assert/strict");
const { getSeoulDateKey, getSeoulHour, secondsUntilSeoulMidnight } = require("../api/_seoul");
const { withMockedNow } = require("./_helpers");

test("getSeoulDateKey는 UTC 15:00(KST 자정)을 기준으로 날짜가 바뀐다", async () => {
  await withMockedNow("2026-06-15T14:59:59Z", () => {
    assert.equal(getSeoulDateKey(), "2026-06-15");
    assert.equal(getSeoulHour(), 23);
  });

  await withMockedNow("2026-06-15T15:00:00Z", () => {
    assert.equal(getSeoulDateKey(), "2026-06-16");
    assert.equal(getSeoulHour(), 0);
  });
});

test("secondsUntilSeoulMidnight는 KST 자정까지 남은 초를 반환한다", async () => {
  // KST 00:00:00 -> 86400초
  await withMockedNow("2026-06-15T15:00:00Z", () => {
    assert.equal(secondsUntilSeoulMidnight(), 86400);
  });

  // KST 23:00:00 -> 3600초
  await withMockedNow("2026-06-15T14:00:00Z", () => {
    assert.equal(secondsUntilSeoulMidnight(), 3600);
  });

  // KST 23:59:30 -> 30초
  await withMockedNow("2026-06-15T14:59:30Z", () => {
    assert.equal(secondsUntilSeoulMidnight(), 30);
  });
});
