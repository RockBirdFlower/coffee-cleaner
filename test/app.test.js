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
