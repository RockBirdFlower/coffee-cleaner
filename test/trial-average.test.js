const test = require("node:test");
const assert = require("node:assert/strict");
const { average } = require("../scripts/trial-average");

test("숫자 배열의 평균을 돌려준다", () => {
  assert.equal(average([1, 2, 3]), 2);
});

test("빈 배열의 평균은 0이다", () => {
  assert.equal(average([]), 0);
});
