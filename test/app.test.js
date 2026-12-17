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

// 오늘(06-16) 좋아요를 받았거나 받기 전인 화면에 응답이 차례로 올 때의 숫자와 날짜
function applyLikesInOrder(payloads) {
  const context = { likeCounts: null, likeDate: "", renderLikes() {} };
  vm.runInNewContext(extractFunction("applyLikes"), context);
  payloads.forEach(([date, dtech]) => context.applyLikes({ date, counts: { dtech } }));
  return [context.likeDate, context.likeCounts.dtech];
}

test("새 날짜의 좋아요를 받은 뒤 온 어제 응답은 버린다", () => {
  assert.deepEqual(applyLikesInOrder([["2026-06-16", 3], ["2026-06-15", 40]]), ["2026-06-16", 3]);
  assert.deepEqual(applyLikesInOrder([["2026-06-15", 40], ["2026-06-16", 0]]), ["2026-06-16", 0]);
});

test("늦게 온 어제의 좋아요 응답은 오늘 누른 것으로 저장하지 않는다", async () => {
  for (const [date, expected] of [["2026-06-15", []], ["2026-06-16", ["dtech"]]]) {
    const saved = [];
    const context = {
      likeSending: false,
      likeCounts: { dtech: 3 },
      likeDate: "2026-06-16",
      getMyLike: () => null,
      saveMyLike: (id) => saved.push(id),
      renderLikes() {},
      fetchWithTimeout: async () => ({
        ok: true,
        json: async () => ({ ok: true, date, counts: { dtech: 4 } }),
      }),
    };
    vm.runInNewContext(`${extractFunction("applyLikes")}\n${extractFunction("sendLike")}`, context);
    await context.sendLike("dtech");
    assert.deepEqual(saved, expected, date);
  }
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

// 2026-06-16에 연 화면이 /api/holiday 응답을 차례로 받을 때, 다시 시도 타이머를 바로 실행하며 결과를 모은다.
// 응답은 [날짜, 공휴일 이름, 다음 공휴일을 모르는지]이고, Error는 요청 실패, 숫자는 그 상태 코드의 실패다.
async function holidayRun(responses) {
  const notice = { hidden: true, textContent: "" };
  const nexts = [];
  const delays = [];
  let retry = null;
  let requests = 0;
  const context = {
    pageLoadDateKey: "2026-06-16",
    RETRY_DELAY_MS: 5000,
    HOLIDAY_RETRY_MAX_MS: 900000,
    Math: { min: Math.min, random: () => 0.5 },
    document: { getElementById: () => notice },
    showNextHoliday: (next) => nexts.push(next),
    weekdayChip: { classList: { add() {} } },
    setTimeout: (fn, delay) => { retry = fn; delays.push(delay); },
    fetchWithTimeout: async () => {
      const next = responses[requests++];
      if (next instanceof Error) throw next;
      if (typeof next === "number") return { ok: false, status: next };
      return { ok: true, json: async () => ({ ok: true, date: next[0], holiday: next[1], nextUnknown: next[2] }) };
    },
  };
  vm.runInNewContext(extractFunction("loadHoliday"), context);

  await context.loadHoliday();
  while (retry && requests < responses.length) {
    const run = retry;
    retry = null;
    run();
    await new Promise((resolve) => setImmediate(resolve));
  }
  return { requests, delays, pending: retry !== null, text: notice.hidden ? null : notice.textContent };
}

test("공휴일 확인이 실패하거나 어제 답이 오면 간격을 늘려 다시 묻고, 오늘 답을 받으면 안내를 띄운다", async () => {
  const run = await holidayRun([new Error("timeout"), 502, ["2026-06-15", null], ["2026-06-16", "임시공휴일"]]);

  assert.equal(run.requests, 4);
  assert.deepEqual(run.delays, [5000, 10000, 20000]);
  assert.equal(run.pending, false);
  assert.match(run.text, /임시공휴일/);
});

test("다시 묻는 간격은 15분을 넘지 않는다", async () => {
  const run = await holidayRun(Array(11).fill(502));

  assert.deepEqual(run.delays.slice(-3), [900000, 900000, 900000]);
});

test("오늘이 공휴일이 아니거나 서버가 더 뒤 날짜면 다시 묻지 않는다", async () => {
  for (const response of [["2026-06-16", null], ["2026-06-17", "임시공휴일"]]) {
    const run = await holidayRun([response]);
    assert.deepEqual(run, { requests: 1, delays: [], pending: false, text: null });
  }
});

test("내년 목록을 못 받아 다음 공휴일을 모르면 간격을 늘려 다시 묻고, 모두 받으면 그친다", async () => {
  const unknown = ["2026-06-16", null, true];
  const run = await holidayRun([unknown, 502, unknown, ["2026-06-16", null]]);

  assert.deepEqual(run, { requests: 4, delays: [5000, 10000, 20000], pending: false, text: null });
});

test("오늘이 공휴일이면 다음 공휴일을 몰라 다시 묻기 전에 안내부터 띄운다", async () => {
  const run = await holidayRun([["2026-06-16", "임시공휴일", true]]);

  assert.equal(run.requests, 1);
  assert.deepEqual(run.delays, [5000]);
  assert.equal(run.pending, true);
  assert.match(run.text, /임시공휴일/);
});

// app.js 전체를 가짜 화면과 가짜 시계에서 돌린다. 메뉴와 연결 확인 요청만 net.ok에 따라 성공하고 나머지는 늘 실패한다.
async function openPage({ ok = true, onLine = true } = {}) {
  let now = Date.parse("2026-06-16T01:00:00Z");
  let seq = 0;
  const timers = new Map();
  const elements = {};
  const listeners = {};
  const net = { ok, items: [{ id: "a", name: "A", imageUrl: "a.jpg" }], lunchRequests: 0, checkRequests: 0, reloads: 0 };
  const element = () => ({
    listeners: {},
    hidden: true,
    textContent: "",
    innerHTML: "",
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    style: { setProperty() {} },
    addEventListener(type, fn) { this.listeners[type] = fn; },
    setAttribute() {},
  });
  const listen = (type, fn) => (listeners[type] = listeners[type] || []).push(fn);
  const addTimer = (fn, delay, every) => {
    timers.set(++seq, { fn, at: now + delay, every });
    return seq;
  };
  class FakeDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : [now]));
    }
    static now() {
      return now;
    }
  }
  const document = {
    visibilityState: "visible",
    addEventListener: listen,
    getElementById: (id) => (elements[id] = elements[id] || element()),
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  const navigator = { onLine };
  vm.runInNewContext(source, {
    document,
    navigator,
    window: { addEventListener: listen, location: { pathname: "/", search: "", replace: () => { net.reloads += 1; } } },
    localStorage: { getItem: () => null, setItem() {} },
    Date: FakeDate,
    Intl,
    AbortController,
    setTimeout: (fn, delay) => addTimer(fn, delay || 0),
    setInterval: (fn, delay) => addTimer(fn, delay, delay),
    clearTimeout: (id) => timers.delete(id),
    fetch: async (url) => {
      if (url.startsWith("/manifest.webmanifest")) {
        net.checkRequests += 1;
        return net.ok && navigator.onLine ? { ok: true } : { ok: false, status: 502 };
      }
      if (url !== "/api/lunch") throw new Error("offline");
      net.lunchRequests += 1;
      if (!net.ok || !navigator.onLine) return { ok: false, status: 502 };
      return { ok: true, json: async () => ({ items: net.items }) };
    },
  });

  const settle = () => new Promise((resolve) => setImmediate(resolve));
  const emit = async (type, event = {}) => {
    for (const fn of listeners[type] || []) fn(event);
    await settle();
  };
  const wait = async (seconds) => {
    const end = now + seconds * 1000;
    for (;;) {
      const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      const [id, timer] = due;
      now = timer.at;
      if (timer.every) timer.at += timer.every;
      else timers.delete(id);
      timer.fn();
      await settle();
    }
    now = end;
  };
  await settle();
  return {
    net,
    wait,
    emit,
    element: document.getElementById,
    // 타이머는 돌리지 않고 시계만 옮긴다.
    jump(seconds) {
      now += seconds * 1000;
    },
    async click(id, target) {
      elements[id].listeners.click({ target });
      await settle();
    },
    async setOnline(value) {
      navigator.onLine = value;
      await emit(value ? "online" : "offline");
    },
    async setVisible(value) {
      document.visibilityState = value ? "visible" : "hidden";
      await emit("visibilitychange");
    },
    notice: () => (elements.staleNotice.hidden ? null : elements.staleNotice.textContent),
    asking: () => !elements.staleNotice.hidden && elements.staleNotice.textContent.startsWith("인터넷 연결"),
  };
}

test("실패 중에 화면을 여러 번 오가도 1분이 되기 전에는 연결 확인을 부탁하지 않는다", async () => {
  const page = await openPage({ ok: false });
  for (let i = 0; i < 10; i += 1) {
    await page.wait(1);
    await page.emit("focus");
  }
  assert.equal(page.asking(), false);
  assert.ok(page.net.lunchRequests <= 3, `메뉴 요청 ${page.net.lunchRequests}번`);

  await page.wait(49);
  assert.equal(page.asking(), false);
  await page.wait(2);
  assert.equal(page.asking(), true);
});

test("실패 뒤 자동 재시도는 최소 간격을 기다리지 않고, 성공하면 안내를 내린다", async () => {
  const page = await openPage({ ok: false });
  await page.wait(36);
  assert.equal(page.net.lunchRequests, 4); // 0·5·15·35초

  await page.wait(30);
  assert.equal(page.asking(), true);
  page.net.ok = true;
  await page.wait(10);
  assert.equal(page.asking(), false);
});

test("연결이 끊긴 채 1분이 지나면 연결 확인을 부탁한다", async () => {
  for (const startOnline of [true, false]) {
    const page = await openPage({ onLine: startOnline });
    if (startOnline) await page.setOnline(false);
    await page.wait(59);
    assert.equal(page.asking(), false);
    await page.wait(2);
    assert.equal(page.asking(), true);
  }
});

test("잠깐 끊겼다 돌아오면 남은 시간 때문에 안내가 뜨지 않고, 다시 끊기면 새로 1분을 잰다", async () => {
  const page = await openPage();
  await page.setOnline(false);
  await page.wait(10);
  await page.setVisible(false);
  await page.setOnline(true);
  await page.wait(100);
  await page.setVisible(true);
  assert.equal(page.asking(), false);

  await page.setOnline(false);
  await page.wait(59);
  assert.equal(page.asking(), false);
  await page.wait(2);
  assert.equal(page.asking(), true);
});

test("실패한 뒤 오래 숨겨 둔 화면에 돌아와 또 실패해도 곧바로 연결 확인을 부탁하지 않는다", async () => {
  const page = await openPage({ ok: false });
  await page.wait(16); // 0·5·15초 실패
  await page.setVisible(false);
  await page.wait(600);
  await page.setVisible(true);
  assert.equal(page.asking(), false);
  await page.wait(61);
  assert.equal(page.asking(), true);
});

// 화면에 shown이 보이는 상태에서 메뉴를 다시 받는다. 사진 주소(오류 카드는 "오류")로 결과를 본다.
function openLunchRefresh(shown) {
  let response;
  let modalOpen = false;
  const classList = { contains: () => modalOpen, remove() { modalOpen = false; } };
  const context = {
    document: {
      body: { classList },
      getElementById: () => ({ classList, innerHTML: "" }),
    },
    lunchItems: shown,
    lunchFetching: false,
    lastLunchFetchAt: 0,
    pendingLunchItems: null,
    lunchModalHistoryPushed: false,
    lunchModalOpener: null,
    fetchWithTimeout: async () => ({ ok: true, json: async () => ({ items: response }) }),
    renderLunchBoard: (items) => { context.lunchItems = items; },
    markLunchChecked() {},
    noteRefreshSuccess() {},
    noteRefreshFailure() {},
    updateStaleNotice() {},
  };
  vm.runInNewContext([
    "isLunchModalOpen", "hasLunchError", "getLunchSignature", "applyRefreshedLunchItems", "refreshLunchMenus", "hideLunchModal",
  ].map(extractFunction).join("\n"), context);
  return {
    async receive(items) {
      response = items;
      await context.refreshLunchMenus(0);
    },
    openModal() { modalOpen = true; },
    closeModal() { context.hideLunchModal(); },
    shown: () => context.lunchItems.map((item) => `${item.id}=${item.error ? "오류" : item.imageUrl}`),
  };
}

const menu = (id, imageUrl) => ({ id, imageUrl });
const menuError = (id) => ({ id, error: true });

test("한 식당 조회가 실패해도 정상으로 온 다른 식당의 새 식단표는 반영한다", async () => {
  const page = openLunchRefresh([menu("a", "지난주"), menu("b", "지난주")]);
  for (let i = 0; i < 3; i += 1) {
    await page.receive([menu("a", "이번주"), menuError("b")]);
    assert.deepEqual(page.shown(), ["a=이번주", "b=지난주"]);
  }
});

test("오류 카드였던 식당이 복구될 때 다른 식당이 실패하면, 그 식당의 식단표는 그대로 둔다", async () => {
  const page = openLunchRefresh([menuError("a"), menu("b", "지난주")]);
  await page.receive([menu("a", "이번주"), menuError("b")]);
  assert.deepEqual(page.shown(), ["a=이번주", "b=지난주"]);
});

test("보이는 식단표가 없는 식당은 오류로 오면 오류 카드를 보여 준다", async () => {
  const page = openLunchRefresh([{ name: "점심 메뉴", error: true }]);
  await page.receive([menu("a", "이번주"), menuError("b")]);
  assert.deepEqual(page.shown(), ["a=이번주", "b=오류"]);
});

test("크게 보는 중에 받은 새 식단표는 이어서 그 식당이 오류로 와도 닫을 때 반영한다", async () => {
  const page = openLunchRefresh([menu("a", "지난주"), menu("b", "지난주")]);
  page.openModal();
  await page.receive([menu("a", "이번주"), menu("b", "지난주")]);
  await page.receive([menuError("a"), menu("b", "이번주")]);
  assert.deepEqual(page.shown(), ["a=지난주", "b=지난주"]);

  page.closeModal();
  assert.deepEqual(page.shown(), ["a=이번주", "b=이번주"]);
});

test("일부 식당만 실패하는 동안에는 메뉴 확인 시각을 갱신하지 않고 자동 재시도를 계속한다", async () => {
  const page = await openPage();
  const checkedAt = page.element("checkedAt");
  checkedAt.textContent = "이전 확인";
  page.net.items = [{ id: "a", name: "A", imageUrl: "new.jpg" }, { id: "b", name: "B", error: true }];
  page.jump(61);
  await page.emit("focus");
  assert.equal(page.net.lunchRequests, 2);
  assert.match(page.element("lunchBoard").innerHTML, /new\.jpg/);
  assert.equal(checkedAt.textContent, "이전 확인");

  await page.wait(6);
  assert.equal(page.net.lunchRequests, 3);
  await page.wait(10);
  assert.equal(page.net.lunchRequests, 4);
  assert.equal(checkedAt.textContent, "이전 확인");

  page.net.items = [{ id: "a", name: "A", imageUrl: "new.jpg" }, { id: "b", name: "B", imageUrl: "b.jpg" }];
  await page.wait(20);
  assert.notEqual(checkedAt.textContent, "이전 확인");
});

// 새로고침 버튼과 오류 카드의 '다시 시도' 버튼
const manualRetries = {
  새로고침: (page) => page.click("manualRefreshBtn"),
  "다시 시도": (page) => page.click("lunchBoard", { closest: (selector) => selector.includes("retry-lunch") }),
};

test("날짜가 바뀐 뒤 버튼으로 다시 받으면 메뉴만 바꾸지 않고 화면을 새로 연다", async () => {
  for (const [name, press] of Object.entries(manualRetries)) {
    const page = await openPage();
    page.jump(86400);
    await press(page);

    assert.equal(page.net.reloads, 1, name);
    assert.equal(page.net.lunchRequests, 1, name);
  }
});

test("날짜가 같으면 버튼은 화면을 새로 열지 않고 메뉴를 다시 받는다", async () => {
  for (const [name, press] of Object.entries(manualRetries)) {
    const page = await openPage();
    page.jump(60);
    await press(page);

    assert.equal(page.net.reloads, 0, name);
    assert.equal(page.net.lunchRequests, 2, name);
  }
});

test("연결이 끊긴 채 날짜가 바뀐 화면에 돌아오면 실패로 세지 않고, 연결되면 새로 연다", async () => {
  const page = await openPage();
  await page.setVisible(false);
  await page.setOnline(false);
  page.jump(86400);
  await page.setVisible(true);
  await page.emit("pageshow", { persisted: true });
  await page.wait(4);

  assert.equal(page.net.checkRequests, 0);
  assert.equal(page.notice(), null);
  await page.wait(61);
  assert.equal(page.asking(), true);

  await page.setOnline(true);
  assert.equal(page.net.reloads, 1);
});

// 다음 공휴일 표시
function nextHolidayText(next, today = "2026-12-17") {
  const label = { hidden: true, textContent: "" };
  const context = { pageLoadDateKey: today, document: { getElementById: () => label } };
  vm.runInNewContext(extractFunction("showNextHoliday"), context);
  context.showNextHoliday(next);
  return label.hidden ? null : label.textContent;
}

test("다음 공휴일은 이름과 남은 날로 보여 주고, 해를 넘겨도 센다", () => {
  assert.equal(nextHolidayText({ date: "2026-12-25", name: "크리스마스" }), "크리스마스 D-8");
  assert.equal(nextHolidayText({ date: "2027-01-01", name: "새해" }, "2026-12-26"), "새해 D-6");
});

test("다음 공휴일을 모르거나 날짜가 맞지 않으면 표시를 숨긴 채 둔다", () => {
  for (const next of [null, undefined, {}, { date: "이상함", name: "?" }, { date: "2026-12-17", name: "오늘" }]) {
    assert.equal(nextHolidayText(next), null, JSON.stringify(next));
  }
});

test("이 화면의 날짜와 같은 답에서만 다음 공휴일을 받는다", async () => {
  for (const [date, expected] of [["2026-06-16", 1], ["2026-06-17", 0]]) {
    const seen = [];
    const context = {
      pageLoadDateKey: "2026-06-16",
      RETRY_DELAY_MS: 5000,
      showNextHoliday: (next) => seen.push(next),
      fetchWithTimeout: async () => ({
        ok: true,
        json: async () => ({ ok: true, date, holiday: null, next: { date: "2026-07-17", name: "제헌절" } }),
      }),
    };
    vm.runInNewContext(extractFunction("loadHoliday"), context);
    await context.loadHoliday();
    assert.equal(seen.length, expected, date);
  }
});

// 놀이 버튼 줄과 놀이 창
const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");

test("탭 없이 메뉴판이 늘 보이고, 놀이 버튼 세 개와 놀이별 창 내용이 있다", () => {
  assert.doesNotMatch(html, /role="tab|data-tab|mainTabs|restPanel/);
  assert.match(html, /<div class="actions" id="lunchBoard"><\/div>/);
  assert.match(html, /id="gameModal" role="dialog" aria-modal="true"/);
  for (const name of ["coffee", "baseball", "lotto"]) {
    assert.match(html, new RegExp(`<button type="button" data-game="${name}"`));
    assert.match(html, new RegExp(`data-game-panel="${name}" aria-labelledby="\\w+" hidden`));
  }
});

function openGameModalPage() {
  const seen = { pushed: 0, backs: 0, focused: null, label: null };
  const classes = () => {
    const set = new Set();
    return { add: (c) => set.add(c), remove: (c) => set.delete(c), contains: (c) => set.has(c) };
  };
  const panels = ["coffee", "baseball", "lotto"].map((name) => ({
    hidden: true,
    innerHTML: `${name} 진행 중`,
    getAttribute: (attr) => (attr === "data-game-panel" ? name : `${name}Title`),
  }));
  const body = { classList: classes() };
  const modal = {
    classList: classes(),
    querySelectorAll: () => panels,
    querySelector: (selector) => (selector === ".game-close" ? { focus: () => { seen.focused = "close"; } } : {}),
    setAttribute: (name, value) => { if (name === "aria-labelledby") seen.label = value; },
  };
  const context = {
    gameModalHistoryPushed: false,
    gameModalOpener: null,
    document: { body, getElementById: () => modal },
    history: {
      pushState: () => { seen.pushed += 1; },
      back: () => { seen.backs += 1; },
    },
  };
  vm.runInNewContext(["showGameModal", "hideGameModal", "closeGameModal"].map(extractFunction).join("\n"), context);
  return {
    context, seen, panels, modal, body,
    open: (name) => context.showGameModal({
      getAttribute: () => name,
      focus: () => { seen.focused = name; },
    }),
  };
}

test("놀이 버튼을 누르면 그 놀이 하나만 창으로 뜨고, 뒤 화면 스크롤을 막는다", () => {
  const page = openGameModalPage();
  page.open("baseball");
  assert.deepEqual(page.panels.map((panel) => panel.hidden), [true, false, true]);
  assert.equal(page.seen.label, "baseballTitle");
  assert.equal(page.modal.classList.contains("active"), true);
  assert.equal(page.body.classList.contains("modal-open"), true);
  assert.equal(page.seen.focused, "close");
  assert.equal(page.seen.pushed, 1);
});

test("놀이 창 닫기는 쌓아 둔 기록을 되돌리고, popstate에서 닫으며 눌렀던 버튼으로 초점을 돌린다", () => {
  const page = openGameModalPage();
  page.open("lotto");
  page.context.closeGameModal();
  assert.equal(page.seen.backs, 1);
  assert.equal(page.modal.classList.contains("active"), true);

  page.context.hideGameModal();
  assert.equal(page.modal.classList.contains("active"), false);
  assert.equal(page.body.classList.contains("modal-open"), false);
  assert.equal(page.seen.focused, "lotto");
});

test("놀이 창이 닫혀 있을 때의 popstate는 초점을 옮기지 않는다", () => {
  const page = openGameModalPage();
  page.open("coffee");
  page.context.hideGameModal();
  page.seen.focused = null;
  page.context.hideGameModal();
  assert.equal(page.seen.focused, null);
});

test("놀이 창을 닫았다 다시 열어도 안의 내용을 다시 만들지 않는다", () => {
  const page = openGameModalPage();
  for (const name of ["coffee", "baseball", "lotto", "coffee"]) {
    page.open(name);
    page.context.hideGameModal();
  }
  assert.deepEqual(page.panels.map((panel) => panel.innerHTML), ["coffee 진행 중", "baseball 진행 중", "lotto 진행 중"]);
});

test("놀이 버튼, 창 바깥, ✕에 처리기가 걸려 있다", async () => {
  const page = await openPage();
  const modal = page.element("gameModal");
  modal.closest = () => null;
  let hidden = 0;
  modal.classList.contains = () => { hidden += 1; return false; };

  await page.click("gameDock", { closest: () => null });
  const press = (target) => modal.listeners.click({ target, currentTarget: modal });
  press({ closest: () => null });
  assert.equal(hidden, 0, "창 안쪽");
  press({ closest: (selector) => (selector === ".game-close" ? {} : null) });
  assert.equal(hidden, 1, "✕");
  const at = (type, target) => modal.listeners[type]({ target, currentTarget: modal });
  const inside = {};
  at("pointerdown", inside); at("pointerup", modal); press(modal);
  assert.equal(hidden, 1, "안에서 누르고 밖에서 뗌");
  at("pointerdown", modal); at("pointerup", inside); press(modal);
  assert.equal(hidden, 1, "밖에서 누르고 안에서 뗌");
  at("pointerdown", modal); at("pointerup", modal); press(modal);
  assert.equal(hidden, 2, "창 바깥");
  press(modal);
  assert.equal(hidden, 2, "클릭 뒤 상태 초기화");
});

test("Esc는 열린 놀이 창을 닫는다", async () => {
  for (const [id, expected] of [["gameModal", ["game"]], ["lunchModal", ["lunch"]]]) {
    let handler;
    const closed = [];
    const context = {
      document: {
        addEventListener: (type, fn) => { handler = fn; },
        querySelector: () => ({ id }),
      },
      closeGameModal: () => closed.push("game"),
      closeLunchModal: () => closed.push("lunch"),
    };
    const listener = source.match(/^  document\.addEventListener\('keydown'[\s\S]*?^  }\);$/m)[0];
    vm.runInNewContext(listener, context);
    handler({ key: "Escape" });
    assert.deepEqual(closed, expected);
  }
});

test("커피 카드는 5명까지 한 줄이고, 6명부터 PC는 두 줄·휴대폰은 한 줄에 4장이다", () => {
  for (const [count, cols, mobile] of [[2, 2, 2], [5, 5, 5], [6, 3, 4], [7, 4, 4], [12, 6, 4]]) {
    const props = {};
    const element = { style: { setProperty: (name, value) => { props[name] = value; } } };
    const context = {
      coffeeCount: count,
      document: { getElementById: () => element },
      updateCoffeeStepper() {},
    };
    vm.runInNewContext(`${extractFunction("startCoffee")}\nstartCoffee();`, context);
    assert.deepEqual(props, { "--cols": cols, "--cols-mobile": mobile }, String(count));
  }
});

test("로또를 뽑으면 복사 버튼이 나오고 버튼 이름이 '다시 뽑기'가 된다", () => {
  const elements = {};
  const context = {
    lastLottoText: "",
    document: { getElementById: (id) => (elements[id] = elements[id] || { hidden: true }) },
  };
  vm.runInNewContext(`${extractFunction("generateLotto")}\ngenerateLotto();`, context);
  assert.match(html, /id="lottoCopyBtn" hidden>번호 복사</);
  assert.match(html, /id="lottoRerollBtn">번호 뽑기</);
  assert.equal(elements.lottoCopyBtn.hidden, false);
  assert.equal(elements.lottoRerollBtn.textContent, "다시 뽑기");
  assert.equal(elements.lottoNumbers.innerHTML.match(/class="lotto-ball ball-/g).length, 6);
  assert.match(context.lastLottoText, /^(\d+, ){5}\d+ \+ \d+$/);
});

function openBaseball(secret = "027") {
  let focused = null;
  const elements = {};
  const context = {
    BASEBALL_MAX_TRIES: 9,
    baseballSecret: "",
    baseballGuesses: [],
    baseballDone: false,
    document: {
      getElementById: (id) => (elements[id] = elements[id] || {
        value: "", disabled: false, textContent: "", innerHTML: "", focus() { focused = id; },
      }),
    },
  };
  const functions = [
    "judgeBaseball", "formatBaseballResult", "renderBaseballHistory", "baseballInputError", "submitBaseball", "resetBaseball",
  ].map(extractFunction).join("\n");
  vm.runInNewContext(functions, context);
  context.makeBaseballSecret = () => secret;
  const el = context.document.getElementById;
  return {
    context,
    el,
    focused: () => focused,
    pitch(guess) {
      el("baseballInput").value = guess;
      context.submitBaseball({ preventDefault() {} });
      return el("baseballStatus").textContent;
    },
    // 브라우저처럼 Enter 는 포커스된 곳에 간다: 새 게임 버튼이면 클릭, 열린 입력칸이면 제출, 그 밖에는 아무 일도 없다.
    pressEnter() {
      if (focused === "baseballResetBtn") context.resetBaseball();
      else if (focused === "baseballInput" && !el("baseballInput").disabled) context.submitBaseball({ preventDefault() {} });
    },
  };
}

test("숫자야구 정답은 늘 서로 다른 숫자 3개다", () => {
  const context = {};
  vm.runInNewContext(extractFunction("makeBaseballSecret"), context);
  for (let i = 0; i < 2000; i += 1) {
    const secret = context.makeBaseballSecret();
    assert.match(secret, /^\d{3}$/);
    assert.equal(new Set(secret).size, 3, secret);
  }
});

test("숫자야구는 자리까지 맞으면 스트라이크, 숫자만 맞으면 볼, 하나도 없으면 아웃이다", () => {
  const context = {};
  vm.runInNewContext(["judgeBaseball", "formatBaseballResult"].map(extractFunction).join("\n"), context);
  const call = (guess) => context.formatBaseballResult(context.judgeBaseball("027", guess));
  assert.equal(call("027"), "3스트라이크");
  assert.equal(call("072"), "1스트라이크 2볼");
  assert.equal(call("270"), "3볼");
  assert.equal(call("051"), "1스트라이크");
  assert.equal(call("503"), "1볼");
  assert.equal(call("345"), "아웃");
});

test("숫자야구에서 잘못 넣거나 이미 던진 숫자는 기회를 쓰지 않는다", () => {
  const game = openBaseball();
  for (const bad of ["", "12", "1234", "1a3", "<b>"]) assert.equal(game.pitch(bad), "숫자 3자리를 입력해 주세요", bad);
  assert.equal(game.pitch("112"), "서로 다른 숫자 3개를 입력해 주세요");
  assert.equal(game.context.baseballGuesses.length, 0);
  assert.equal(game.pitch("345"), "345: 아웃. 8번 남았습니다");
  assert.equal(game.pitch("345"), "이미 던진 숫자입니다");
  assert.equal(game.context.baseballGuesses.length, 1);
});

test("숫자야구는 맞히면 입력을 잠그고 결과 문구로 포커스를 옮긴다", () => {
  const game = openBaseball();
  game.pitch("345");
  assert.equal(game.focused(), "baseballInput");
  assert.equal(game.pitch("027"), "정답! 2번 만에 맞혔습니다");
  assert.equal(game.el("baseballInput").disabled, true);
  assert.equal(game.el("baseballSubmitBtn").disabled, true);
  assert.equal(game.focused(), "baseballStatus");
  game.pitch("123");
  assert.equal(game.context.baseballGuesses.length, 2);
});

test("숫자야구는 9번 안에 못 맞히면 정답을 알려 주고 끝난다", () => {
  const game = openBaseball();
  const misses = ["345", "346", "348", "349", "356", "358", "359", "368"];
  for (const guess of misses) game.pitch(guess);
  assert.equal(game.context.baseballDone, false);
  assert.equal(game.pitch("369"), "아웃. 아쉬워요, 정답은 027이었습니다");
  assert.equal(game.context.baseballDone, true);
});

for (const [name, guesses] of [
  ["맞힌", ["345", "027"]],
  ["기회를 다 쓴", ["345", "346", "348", "349", "356", "358", "359", "368", "369"]],
]) {
  test(`숫자야구는 ${name} 직후 Enter 를 더 눌러도 결과와 기록이 남는다`, () => {
    const game = openBaseball();
    for (const guess of guesses) game.pitch(guess);
    assert.equal(game.context.baseballDone, true);
    assert.equal(game.focused(), "baseballStatus");
    const status = game.el("baseballStatus").textContent;
    const history = game.el("baseballHistory").innerHTML;
    assert.equal(history.match(/<b>/g).length, guesses.length);
    game.pressEnter();
    game.pressEnter();
    assert.equal(game.context.baseballDone, true);
    assert.equal(game.el("baseballStatus").textContent, status);
    assert.equal(game.el("baseballHistory").innerHTML, history);
  });
}

test("숫자야구 기록은 늘 9칸이고, 던진 칸에는 숫자와 S·B 또는 아웃을 쓴다", () => {
  const game = openBaseball();
  const cells = () => game.el("baseballHistory").innerHTML.match(/<li.*?<\/li>/g);
  game.context.renderBaseballHistory();
  assert.equal(cells().length, 9);
  for (const guess of ["072", "345", "270", "027"]) game.pitch(guess);
  assert.equal(cells().length, 9);
  assert.deepEqual(cells().slice(0, 4), [
    '<li class="is-used"><b>072</b><span>1S 2B</span></li>',
    '<li class="is-used"><b>345</b><span>아웃</span></li>',
    '<li class="is-used"><b>270</b><span>3B</span></li>',
    '<li class="is-hit"><b>027</b><span>3S</span></li>',
  ]);
  assert.equal(cells()[4], '<li><span aria-hidden="true">5</span></li>');
});

test("숫자야구 결과 문구는 포커스를 받을 수 있고 Tab 순서에는 들지 않는다", () => {
  const html = require("node:fs").readFileSync(require("node:path").join(__dirname, "..", "index.html"), "utf8");
  assert.match(html, /<p[^>]*id="baseballStatus"[^>]*tabindex="-1"/);
});

test("숫자야구 새 게임은 기록과 정답을 지우고 다시 던질 수 있게 한다", () => {
  const game = openBaseball();
  game.pitch("027");
  game.context.resetBaseball();
  assert.equal(game.context.baseballSecret, "");
  assert.doesNotMatch(game.el("baseballHistory").innerHTML, /<b>|is-used|is-hit/);
  assert.equal(game.el("baseballStatus").textContent, "9번 남았습니다");
  assert.equal(game.el("baseballInput").disabled, false);
  assert.equal(game.el("baseballSubmitBtn").disabled, false);
  assert.equal(game.pitch("345"), "345: 아웃. 8번 남았습니다");
});

test("숫자야구 폼과 새 게임 버튼에 처리기가 걸려 있다", async () => {
  const page = await openPage();
  assert.equal(typeof page.element("baseballForm").listeners.submit, "function");
  assert.equal(typeof page.element("baseballResetBtn").listeners.click, "function");
});
