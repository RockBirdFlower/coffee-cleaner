function createMockRes() {
  const headers = {};
  return {
    statusCode: 200,
    headers,
    body: undefined,
    setHeader(name, value) {
      headers[name.toLowerCase()] = value;
    },
    getHeader(name) {
      return headers[name.toLowerCase()];
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
}

function createTextResponse(text, { ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    async text() {
      return text;
    },
  };
}

function createJsonResponse(data, { ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    async json() {
      return data;
    },
  };
}

async function withMockedFetch(impl, fn) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = impl;
  try {
    return await fn();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

async function withMockedNow(isoString, fn) {
  const originalNow = Date.now;
  const fixedMs = Date.parse(isoString);
  Date.now = () => fixedMs;
  try {
    return await fn();
  } finally {
    Date.now = originalNow;
  }
}

module.exports = {
  createMockRes,
  createTextResponse,
  createJsonResponse,
  withMockedFetch,
  withMockedNow,
};
