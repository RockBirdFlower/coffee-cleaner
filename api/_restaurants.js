// 구내식당 목록. api/lunch.js와 api/likes.js가 같은 식당 ID를 공유한다.
// 파일 이름이 _로 시작해서 Vercel이 API 주소로 만들지 않는다.

const LUNCH_SOURCES = [
  {
    id: "dtech",
    name: "디테크 구내식당",
    channelUrl: "https://pf.kakao.com/_nkwxeG",
    fetchUrl: "https://pf.kakao.com/_nkwxeG",
  },
  {
    id: "cookingtree",
    name: "쿠킹트리 구내식당",
    channelUrl: "https://pf.kakao.com/_eAqyxj",
    fetchUrl: "https://pf.kakao.com/_eAqyxj",
  },
];

const RESTAURANT_IDS = LUNCH_SOURCES.map((source) => source.id);

module.exports = { LUNCH_SOURCES, RESTAURANT_IDS };
