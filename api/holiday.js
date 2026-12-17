// 오늘이 공휴일인지와 다음 공휴일을 알려 준다. 공휴일에는 식당이 쉬어 이전 메뉴가 남아 있을 수 있다.
// 가입 없이 쓰는 Nager.Date에서 받는다. 대체공휴일과 선거일도 들어 있다.
const { getSeoulDateKey, secondsUntilSeoulMidnight } = require("./_seoul");
const TIMEOUT_MS = 5000;

async function fetchHolidays(year) {
  const response = await fetch(`https://date.nager.at/api/v3/PublicHolidays/${year}/KR`, {
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const holidays = await response.json();
  if (!Array.isArray(holidays)) throw new Error("unexpected response");
  return holidays;
}

module.exports = async function handler(req, res) {
  if (req.method !== "GET") {
    res.status(405).json({ ok: false, message: "Method Not Allowed" });
    return;
  }

  const date = getSeoulDateKey();

  const year = Number(date.slice(0, 4));

  try {
    // 연말에도 다음 공휴일이 나오도록 다음 해 목록을 함께 받는다. 다음 해 목록은 못 받아도 오늘 안내는 그대로 낸다.
    const [holidays, nextYearHolidays] = await Promise.all([
      fetchHolidays(year),
      fetchHolidays(year + 1).catch(() => null),
    ]);
    const today = holidays.find((holiday) => holiday.date === date);
    const upcoming = holidays.concat(nextYearHolidays || [])
      .filter((holiday) => holiday.date > date)
      .sort((a, b) => a.date.localeCompare(b.date))[0];
    const next = upcoming ? { date: upcoming.date, name: upcoming.localName } : null;

    // KST 자정을 넘겨 전날 응답이 캐시되지 않도록 남은 자정 시간 안으로 제한한다.
    // 하한을 두면 자정을 넘기므로 두지 않는다. 남은 시간이 1초 미만이면 0이 되고 캐시하지 않는다.
    const maxAge = Math.min(3600, secondsUntilSeoulMidnight());
    // 응답을 기다리는 사이 날짜가 바뀌었으면 전날 답을 캐시하지 않는다(maxAge가 새 날 기준이 되므로).
    const sameDay = getSeoulDateKey() === date;
    // 다음 해 목록을 못 받아 다음 공휴일을 모르는 답은 캐시하지 않는다. 다음 요청에서 다시 받는다.
    const complete = next || nextYearHolidays;
    res.setHeader("Cache-Control", sameDay && complete && maxAge > 0 ? `public, max-age=0, s-maxage=${maxAge}` : "no-store");
    res.status(200).json({ ok: true, date, holiday: today ? today.localName : null, next });
  } catch (error) {
    res.setHeader("Cache-Control", "no-store");
    res.status(502).json({ ok: false, message: "공휴일 정보를 가져오지 못했습니다." });
  }
};
