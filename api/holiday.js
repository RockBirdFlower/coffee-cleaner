// 오늘이 공휴일인지 알려 준다. 공휴일에는 식당이 쉬어 이전 메뉴가 남아 있을 수 있다.
// 가입 없이 쓰는 Nager.Date에서 받는다. 대체공휴일과 선거일도 들어 있다.
const { getSeoulDateKey, secondsUntilSeoulMidnight } = require("./_seoul");
const TIMEOUT_MS = 5000;

module.exports = async function handler(req, res) {
  if (req.method !== "GET") {
    res.status(405).json({ ok: false, message: "Method Not Allowed" });
    return;
  }

  const date = getSeoulDateKey();

  try {
    const response = await fetch(`https://date.nager.at/api/v3/PublicHolidays/${date.slice(0, 4)}/KR`, {
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const today = (await response.json()).find((holiday) => holiday.date === date);

    // KST 자정을 넘겨 전날 응답이 캐시되지 않도록 남은 자정 시간 안으로 제한한다.
    // secondsUntilSeoulMidnight()는 항상 1 이상이라 하한을 따로 두지 않는다(하한이 있으면 자정을 넘긴다).
    const maxAge = Math.min(3600, secondsUntilSeoulMidnight());
    // 응답을 기다리는 사이 날짜가 바뀌었으면 전날 답을 캐시하지 않는다(maxAge가 새 날 기준이 되므로).
    const sameDay = getSeoulDateKey() === date;
    res.setHeader("Cache-Control", sameDay ? `public, max-age=0, s-maxage=${maxAge}` : "no-store");
    res.status(200).json({ ok: true, date, holiday: today ? today.localName : null });
  } catch (error) {
    res.setHeader("Cache-Control", "no-store");
    res.status(502).json({ ok: false, message: "공휴일 정보를 가져오지 못했습니다." });
  }
};
