const { LUNCH_SOURCES } = require("./_restaurants");
const { getSeoulHour } = require("./_seoul");

const KAKAO_TIMEOUT_MS = 5000;

function sanitizeHttpsUrl(url) {
  if (!url) return "";
  const decoded = url.replace(/&amp;/g, "&").replace(/^http:\/\//i, "https://").trim();
  return /^https:\/\//i.test(decoded) ? decoded : "";
}

function upgradeKakaoImageUrl(url) {
  return url.replace(/\/img_m\.jpg(\?.*)?$/i, "/img_xl.jpg");
}

function extractMetaContent(html, propertyName) {
  const patterns = [
    new RegExp(`<meta[^>]+property=["']${propertyName}["'][^>]+content=["']([^"']+)["']`, "i"),
    new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+property=["']${propertyName}["']`, "i"),
    new RegExp(`<meta[^>]+name=["']${propertyName}["'][^>]+content=["']([^"']+)["']`, "i"),
    new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+name=["']${propertyName}["']`, "i"),
  ];

  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match && match[1]) return match[1];
  }

  return "";
}

async function fetchLunchItem(source) {
  try {
    const response = await fetch(source.fetchUrl, {
      headers: {
        "user-agent": "Mozilla/5.0 (compatible; today-lunch-bot/1.0; +https://vercel.com)",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(KAKAO_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const html = await response.text();
    const rawImageUrl = sanitizeHttpsUrl(
      extractMetaContent(html, "og:image") || extractMetaContent(html, "twitter:image")
    );
    const imageUrl = upgradeKakaoImageUrl(rawImageUrl);
    const fallbackImageUrl = rawImageUrl && rawImageUrl !== imageUrl ? rawImageUrl : "";

    if (!imageUrl) {
      return {
        id: source.id,
        name: source.name,
        channelUrl: source.channelUrl,
        error: true,
        message: "프로필 이미지를 찾지 못했습니다.",
      };
    }

    return {
      id: source.id,
      name: source.name,
      title: extractMetaContent(html, "og:title") || source.name,
      description: extractMetaContent(html, "og:description") || "채널 프로필 이미지",
      imageUrl,
      fallbackImageUrl,
      dateText: "채널 프로필 이미지",
      linkUrl: source.channelUrl,
      fetchedAt: new Date().toISOString(),
    };
  } catch (error) {
    return {
      id: source.id,
      name: source.name,
      channelUrl: source.channelUrl,
      error: true,
      message: "메뉴 이미지를 가져오지 못했습니다.",
      fetchedAt: new Date().toISOString(),
    };
  }
}

module.exports = async function handler(req, res) {
  if (req.method !== "GET") {
    res.status(405).json({ ok: false, message: "Method Not Allowed" });
    return;
  }

  try {
    const items = await Promise.all(LUNCH_SOURCES.map(fetchLunchItem));

    // 실패 결과가 저장되면 다시 시도해도 캐시가 끝날 때까지 오류만 보인다.
    // 메뉴가 주로 올라오는 오전 10시~오후 1시 사이에는 캐시를 짧게(3분) 유지한다.
    const hour = getSeoulHour();
    const cacheSeconds = hour >= 10 && hour < 13 ? 180 : 900;
    res.setHeader(
      "Cache-Control",
      items.some((item) => item.error) ? "no-store" : `public, max-age=0, s-maxage=${cacheSeconds}`
    );
    res.status(200).json({
      ok: true,
      items,
      lastRefreshedAt: new Date().toISOString(),
    });
  } catch (error) {
    res.status(500).json({
      ok: false,
      message: error.message,
    });
  }
};
