const test = require("node:test");
const assert = require("node:assert/strict");
const config = require("../vercel.json");

test("vercel.json의 outputDirectory는 저장소 최상위 폴더를 가리킨다", () => {
  assert.equal(config.outputDirectory, ".");
});
