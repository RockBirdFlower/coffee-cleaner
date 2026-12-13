// 오늘 방문자 수. 브라우저가 그날 처음 열 때만 POST로 1을 올리고, 그 뒤로는 GET으로 읽기만 한다.
const { getSeoulDateKey, callAbacus } = require("./_abacus");
const { secondsUntilSeoulMidnight } = require("./_seoul");

module.exports = async function handler(req, res) {
  if (req.method !== "GET" && req.method !== "POST") {
    res.status(405).json({ ok: false, message: "Method Not Allowed" });
    return;
  }

  const date = getSeoulDateKey();

  try {
    const count = await callAbacus(req.method === "POST" ? "hit" : "get", "visits", date);

    // 여러 사람이 동시에 열어도 Abacus 호출이 늘지 않게 읽기 결과만 잠깐 저장한다.
    // 전날 답이 자정 뒤에 나가지 않게 남은 자정 시간 안으로 제한한다.
    // 응답을 기다리는 사이 날짜가 바뀌었거나 남은 시간이 1초 미만이면 캐시하지 않는다.
    const maxAge = Math.min(60, secondsUntilSeoulMidnight());
    const cacheable = req.method === "GET" && getSeoulDateKey() === date && maxAge > 0;
    res.setHeader("Cache-Control", cacheable ? `public, max-age=0, s-maxage=${maxAge}` : "no-store");
    res.status(200).json({ ok: true, date, count });
  } catch (error) {
    res.setHeader("Cache-Control", "no-store");
    res.status(502).json({ ok: false, message: "방문자 수를 처리하지 못했습니다." });
  }
};
