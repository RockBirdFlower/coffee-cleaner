const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// app.js는 브라우저용 IIFE라 require할 수 없어, 확인할 함수만 잘라 가짜 화면에서 실행한다.
const source = fs.readFileSync(path.join(__dirname, "..", "app.js"), "utf8");

function extractFunction(name) {
  const match = source.match(new RegExp(`^  function ${name}\\([\\s\\S]*?^  }$`, "m"));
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
