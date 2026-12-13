// 한국 표준시(KST, UTC+9) 기준 날짜·시각 유틸리티.
// 파일 이름이 _로 시작해서 Vercel이 API 주소로 만들지 않는다.

const KST_OFFSET_MS = 9 * 60 * 60000;

function getSeoulNow() {
  return new Date(Date.now() + KST_OFFSET_MS);
}

function getSeoulDateKey() {
  return getSeoulNow().toISOString().slice(0, 10);
}

function getSeoulHour() {
  return getSeoulNow().getUTCHours();
}

function secondsUntilSeoulMidnight() {
  const now = getSeoulNow();
  const elapsedMs =
    (now.getUTCHours() * 3600 +
      now.getUTCMinutes() * 60 +
      now.getUTCSeconds()) * 1000 +
    now.getUTCMilliseconds();
  // 내림해야 캐시가 자정을 넘기지 않는다. 마지막 1초에는 0이 된다.
  return Math.floor((86400000 - elapsedMs) / 1000);
}

module.exports = { getSeoulDateKey, getSeoulHour, secondsUntilSeoulMidnight };
