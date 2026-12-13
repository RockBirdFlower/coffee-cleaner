const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// app.js는 브라우저용 IIFE라 require할 수 없어, 확인할 함수만 잘라 가짜 화면에서 실행한다.
const source = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");

function extractFunction(name) {
  const match = source.match(new RegExp(`^  (?:async )?function ${name}\\([\\s\\S]*?^  }$`, "m"));
  assert.ok(match, `app.js에서 ${name}()을 찾지 못함`);
  return match[0];
}

test("모달을 닫으면 안의 사진을 비운 뒤에 안내를 다시 판단한다", () => {
  const classList = { contains: () => true, remove() {} };
  const content = { innerHTML: '<img class="lunch-modal-image" data-retry="1">' };
  const seenByNotice = [];
  const context = {
    document: {
      body: { classList },
      getElementById: (id) => (id === "lunchModalContent" ? content : { classList }),
    },
    lunchModalHistoryPushed: true,
    lunchModalOpener: null,
    pendingLunchItems: null,
    updateStaleNotice: () => seenByNotice.push(content.innerHTML),
  };

  vm.runInNewContext(`${extractFunction("hideLunchModal")}\nhideLunchModal();`, context);

  assert.equal(content.innerHTML, "");
  assert.deepEqual(seenByNotice, [""]);
});

// 커피 패널이 숨은 상태에서 '커피 내기'를 눌렀을 때 toggleCoffee()가 하는 일을 기록한다.
function reopenCoffee(coffeeStarted, coffeeDone) {
  const seen = { newGames: 0, synced: 0, scrolled: 0 };
  const lotto = { hidden: false };
  const coffee = { hidden: true, scrollIntoView: () => { seen.scrolled += 1; } };
  const context = {
    document: { getElementById: (id) => (id === "lottoResult" ? lotto : coffee) },
    coffeeStarted,
    coffeeDone,
    closeSidePanels: () => assert.fail("숨은 패널을 닫으면 안 됨"),
    startCoffee: () => { seen.newGames += 1; },
    syncQuickActionButtons: () => { seen.synced += 1; },
  };

  vm.runInNewContext(`${extractFunction("toggleCoffee")}\ntoggleCoffee();`, context);
  return { ...seen, lottoHidden: lotto.hidden, coffeeHidden: coffee.hidden };
}

test("진행 중인 커피 내기를 다시 열면 새로 섞지 않고 이어서 보여 준다", () => {
  assert.deepEqual(reopenCoffee(true, false), {
    newGames: 0, synced: 1, scrolled: 1, lottoHidden: true, coffeeHidden: false,
  });
});

test("시작 전이거나 끝난 커피 내기를 다시 열면 새 판을 만든다", () => {
  assert.equal(reopenCoffee(false, false).newGames, 1);
  assert.equal(reopenCoffee(true, true).newGames, 1);
});

// 방문자 수 응답을 [날짜, 숫자] 순서대로 받았을 때 매번 화면에 보이는 숫자(숨겼으면 null)를 모은다.
async function visitTexts(responses) {
  const label = { hidden: true, innerHTML: "" };
  let next;
  const context = {
    document: { getElementById: () => label },
    visitsFetching: false,
    lastVisitsFetchAt: 0,
    visitCount: 0,
    visitDate: "",
    VISIT_ICON: "",
    shouldCountVisit: () => false,
    fetchWithTimeout: async () => ({
      ok: true,
      json: async () => ({ ok: true, date: next[0], count: next[1] }),
    }),
  };
  vm.runInNewContext(extractFunction("loadVisits"), context);

  const seen = [];
  for (next of responses) {
    await context.loadVisits();
    seen.push(label.hidden ? null : Number(label.innerHTML.match(/<b>(\d+)<\/b>/)[1]));
  }
  return seen;
}

test("방문자 수는 같은 날에는 줄지 않고, 새 날짜 응답이 오면 다시 잡는다", async () => {
  assert.deepEqual(
    await visitTexts([["2026-06-15", 40], ["2026-06-15", 39], ["2026-06-16", 3]]),
    [40, 40, 3]
  );
});

test("새 날짜의 방문자 수를 받은 뒤 온 어제 응답은 버린다", async () => {
  assert.deepEqual(await visitTexts([["2026-06-16", 3], ["2026-06-15", 40]]), [3, 3]);
});

test("새 날짜의 방문자 수가 0이면 어제 숫자를 숨기고, 1 이상이 오면 다시 보여 준다", async () => {
  assert.deepEqual(
    await visitTexts([["2026-06-15", 40], ["2026-06-16", 0], ["2026-06-16", 1]]),
    [40, null, 1]
  );
});

// 한 기기에서 [날짜, 시각, 사진] 순서대로 화면을 열었을 때 매번 뜨는 배지 문구를 모은다.
function freshnessTexts(visits) {
  const functions = [
    "isYesterdayDateKey", "formatMonthDay", "formatStaleFreshness", "formatChangedSince", "resolveLunchFreshness",
  ].map(extractFunction).join("\n");
  const map = {};
  let visit;
  const context = {
    loadFreshnessMap: () => map,
    saveFreshnessMap: () => true,
    getSeoulDateKey: () => visit[0],
    formatSeoulDate: () => visit[1],
  };
  vm.runInNewContext(functions, context);

  return visits.map((next) => {
    visit = next;
    const badge = context.resolveLunchFreshness([{ id: "a", imageUrl: visit[2] }]).a;
    return badge ? badge.text : "";
  });
}

test("그날 옛 사진을 본 뒤 바뀌면 '오늘 변경'이고, 이후에는 바뀐 날짜부터 같은 사진이다", () => {
  assert.deepEqual(freshnessTexts([
    ["2026-12-14", "08:50", "A"],
    ["2026-12-14", "10:40", "B"],
    ["2026-12-14", "12:00", "B"],
    ["2026-12-15", "09:00", "B"],
    ["2026-12-16", "09:00", "B"],
  ]), ["", "오늘 변경 (10:40)", "오늘 변경 (10:40)", "어제와 같은 사진", "12월 14일부터 같은 사진"]);
});

test("바뀐 날을 모르는 새 사진은 다음 날 이후에도 바뀐 날짜를 단정하지 않는다", () => {
  assert.deepEqual(freshnessTexts([
    ["2026-12-11", "11:00", "A"],
    ["2026-12-14", "11:00", "B"],
    ["2026-12-14", "12:00", "B"],
    ["2026-12-15", "11:00", "B"],
    ["2026-12-16", "11:00", "B"],
  ]), [
    "", "새 사진 (12월 11일 이후 바뀜)", "새 사진 (12월 11일 이후 바뀜)",
    "어제와 같은 사진", "12월 14일 이전부터 같은 사진",
  ]);
});

test("처음 본 사진이 그대로면 처음 본 날 이전부터 같은 사진이다", () => {
  assert.deepEqual(freshnessTexts([
    ["2026-12-11", "11:00", "A"],
    ["2026-12-14", "11:00", "A"],
  ]), ["", "12월 11일 이전부터 같은 사진"]);
});

test("기기 시계가 뒤로 가면 배지 없이 기준을 다시 잡는다", () => {
  assert.deepEqual(freshnessTexts([
    ["2026-12-15", "10:00", "A"],
    ["2026-12-14", "09:00", "A"],
    ["2026-12-14", "10:00", "B"],
  ]), ["", "", "오늘 변경 (10:00)"]);
});
