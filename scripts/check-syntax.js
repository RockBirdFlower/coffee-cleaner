// 저장소의 모든 JS 파일 문법을 node --check로 검사한다.
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const TARGET_DIRS = [".", "api", "scripts", "test"];

function collectJsFiles() {
  const files = [];
  for (const dir of TARGET_DIRS) {
    const fullDir = path.join(ROOT, dir);
    if (!fs.existsSync(fullDir)) continue;
    for (const entry of fs.readdirSync(fullDir, { withFileTypes: true })) {
      if (entry.isFile() && entry.name.endsWith(".js")) {
        files.push(path.join(fullDir, entry.name));
      }
    }
  }
  return files.sort();
}

const files = collectJsFiles();
for (const file of files) {
  execFileSync(process.execPath, ["--check", file], { stdio: "inherit" });
}
console.log(`Syntax OK (${files.length} files)`);
