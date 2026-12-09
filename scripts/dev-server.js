// 로컬 미리보기 서버: 정적 파일과 실제 api 함수를 실행한다.
// npm run dev            이 PC에서만 접속
// npm run dev -- --lan   같은 네트워크의 휴대폰에서도 접속
const http = require("http");
const fs = require("fs");
const os = require("os");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const PORT = 3200;
const LAN = process.argv.includes("--lan");
const API_ROUTES = ["/api/lunch", "/api/weather", "/api/likes", "/api/visits", "/api/holiday"];
const STATIC_FILES = {
  "/": ["index.html", "text/html; charset=utf-8"],
  "/index.html": ["index.html", "text/html; charset=utf-8"],
  "/style.css": ["style.css", "text/css; charset=utf-8"],
  "/app.js": ["app.js", "application/javascript; charset=utf-8"],
  "/manifest.webmanifest": ["manifest.webmanifest", "application/manifest+json"],
  "/icon.svg": ["icon.svg", "image/svg+xml"],
  "/icon-180.png": ["icon-180.png", "image/png"],
  "/icon-192.png": ["icon-192.png", "image/png"],
  "/icon-512.png": ["icon-512.png", "image/png"],
};

const API_DIR = path.join(ROOT, "api") + path.sep;

function clearApiModuleCache() {
  Object.keys(require.cache).forEach((modulePath) => {
    if (modulePath.startsWith(API_DIR)) {
      delete require.cache[modulePath];
    }
  });
}

function withVercelHelpers(res) {
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (body) => {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify(body));
    return res;
  };
  return res;
}

// Vercel은 JSON 본문을 req.body로 넘겨 주므로 같은 모양을 만들어 준다.
function readJsonBody(req) {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (chunk) => (raw += chunk));
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (error) {
        resolve({});
      }
    });
  });
}

function lanAddresses() {
  return Object.values(os.networkInterfaces())
    .flat()
    .filter((address) => address.family === "IPv4" && !address.internal)
    .map((address) => address.address);
}

http
  .createServer(async (req, res) => {
    const { pathname } = new URL(req.url, "http://localhost");

    if (API_ROUTES.includes(pathname)) {
      // 서버를 재시작하지 않아도 api 하위 공통 모듈(_*.js 포함) 수정이 반영되도록 매번 비운다.
      const handlerPath = path.join(ROOT, pathname + ".js");
      try {
        clearApiModuleCache();
        if (req.method === "POST") req.body = await readJsonBody(req);
        await require(handlerPath)(req, withVercelHelpers(res));
      } catch (error) {
        console.error(`[dev-server] ${pathname} error:`, error);
        if (!res.writableEnded) {
          withVercelHelpers(res).status(500).json({ ok: false, message: "Internal Server Error" });
        }
      }
      return;
    }

    const file = STATIC_FILES[pathname];
    if (!file) {
      res.statusCode = 404;
      res.end("Not found");
      return;
    }
    res.setHeader("Content-Type", file[1]);
    res.setHeader("Cache-Control", "no-store");
    res.end(fs.readFileSync(path.join(ROOT, file[0])));
  })
  .listen(PORT, LAN ? "0.0.0.0" : "127.0.0.1", () => {
    console.log(`http://127.0.0.1:${PORT}`);
    if (LAN) lanAddresses().forEach((address) => console.log(`http://${address}:${PORT}`));
  });
