import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { createPlusServer } from "../server.mjs";

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const TINY_PNG_B64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

function encodeWsTextFrame(str) {
  const payload = Buffer.from(str, "utf8");
  if (payload.length < 126) {
    return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
  }
  const header = Buffer.alloc(4);
  header[0] = 0x81;
  header[1] = 126;
  header.writeUInt16BE(payload.length, 2);
  return Buffer.concat([header, payload]);
}

function decodeWsFrames(buf) {
  const messages = [];
  let offset = 0;
  while (offset + 2 <= buf.length) {
    const b0 = buf[offset];
    const b1 = buf[offset + 1];
    const opcode = b0 & 0x0f;
    const masked = (b1 & 0x80) !== 0;
    let len = b1 & 0x7f;
    let pos = offset + 2;
    if (len === 126) {
      if (pos + 2 > buf.length) break;
      len = buf.readUInt16BE(pos);
      pos += 2;
    } else if (len === 127) {
      if (pos + 8 > buf.length) break;
      len = Number(buf.readBigUInt64BE(pos));
      pos += 8;
    }
    const maskLen = masked ? 4 : 0;
    if (pos + maskLen + len > buf.length) break;
    const mask = masked ? buf.subarray(pos, pos + 4) : null;
    pos += maskLen;
    const data = Buffer.from(buf.subarray(pos, pos + len));
    if (mask) {
      for (let i = 0; i < data.length; i++) data[i] ^= mask[i % 4];
    }
    if (opcode === 0x1) messages.push(data.toString("utf8"));
    offset = pos + len;
  }
  return { messages, remaining: buf.subarray(offset) };
}

function startMockCdpServer() {
  const sockets = new Set();
  let port = 0;
  const server = http.createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/json/version") {
      res.end(JSON.stringify({ Browser: "MockChrome/132.0", "Protocol-Version": "1.3" }));
      return;
    }
    if (req.url === "/json/list") {
      res.end(
        JSON.stringify([
          {
            id: "tab_1",
            type: "page",
            title: "Mock App",
            url: "https://example.test/app",
            webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/tab_1`,
          },
        ])
      );
      return;
    }
    if (req.url?.startsWith("/json/new")) {
      res.end(
        JSON.stringify({
          id: "tab_2",
          type: "page",
          title: "New Tab",
          url: "https://example.test/new",
          webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/tab_2`,
        })
      );
      return;
    }
    res.statusCode = 404;
    res.end("{}");
  });

  server.on("upgrade", (req, socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    const key = req.headers["sec-websocket-key"];
    const accept = crypto.createHash("sha1").update(key + WS_GUID).digest("base64");
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\n" +
        "Upgrade: websocket\r\n" +
        "Connection: Upgrade\r\n" +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );

    let acc = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      acc = Buffer.concat([acc, chunk]);
      const { messages, remaining } = decodeWsFrames(acc);
      acc = remaining;
      for (const raw of messages) {
        let msg;
        try { msg = JSON.parse(raw); } catch { continue; }
        if (msg.method === "Page.enable") {
          socket.write(encodeWsTextFrame(JSON.stringify({ id: msg.id, result: {} })));
        } else if (msg.method === "Page.navigate") {
          socket.write(encodeWsTextFrame(JSON.stringify({ id: msg.id, result: { frameId: "F1" } })));
          socket.write(encodeWsTextFrame(JSON.stringify({ method: "Page.loadEventFired", params: { timestamp: 1 } })));
        } else if (msg.method === "Page.captureScreenshot") {
          socket.write(encodeWsTextFrame(JSON.stringify({ id: msg.id, result: { data: TINY_PNG_B64 } })));
        } else if (msg.method === "Runtime.evaluate") {
          const expr = String(msg.params?.expression || "");
          let value;
          if (expr.includes("interactive_count")) {
            value = {
              title: "Mock App",
              url: "https://example.test/app",
              interactive_count: 2,
              interactive: [
                { tag: "button", selector: "#go", text: "Go" },
                { tag: "input", selector: "#q", text: "", type: "text" },
              ],
              text: "Mock App Shadow DOM content",
            };
          } else if (expr.includes("el.click()")) {
            value = { clicked: true, tag: "button", text: "Go" };
          } else if (expr.includes("el.value =")) {
            value = { filled: true, selector: "#q", length: 5 };
          } else {
            value = { evaluated: true, expr_len: expr.length };
          }
          socket.write(encodeWsTextFrame(JSON.stringify({ id: msg.id, result: { result: { value } } })));
        }
      }
    });
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      port = server.address().port;
      resolve({
        port,
        close: () =>
          new Promise((done) => {
            for (const s of sockets) s.destroy();
            server.close(() => done());
          }),
      });
    });
  });
}

test("CDP Bridge (browser.*): status, targets, open, dom, click, fill, eval, screenshot (_mcp_images) & anti-SSRF", async () => {
  const mock = await startMockCdpServer();
  const { kernel } = await createPlusServer({ lazyRobloxBridge: true });

  try {
    const execRes = await kernel.execute("execute", {
      code: `
        const p = ${mock.port};
        const st = await browser.status({ port: p });
        const tg = await browser.targets({ port: p });
        const op = await browser.open({ url: "https://example.test/app", port: p });
        const dm = await browser.dom({ port: p });
        const cl = await browser.click({ selector: "#go", port: p });
        const fl = await browser.fill({ selector: "#q", value: "hello", press_enter: true, port: p });
        const ev = await browser.eval({ expr: "1 + 1", port: p });
        const shot = await browser.screenshot({ port: p });
        return {
          running: st.running,
          browserName: st.browser,
          targetsCount: tg.count,
          openedFrame: op.frame_id,
          domCount: dm.interactive_count,
          clicked: cl.clicked,
          filled: fl.filled,
          evalOk: ev.value?.evaluated,
          shotBytes: shot.bytes,
          shotHasRawImgInVm: Boolean(shot._mcp_images)
        };
      `,
    });

    assert.equal(execRes.ok, true);
    const r = execRes.data.result;
    assert.equal(r.running, true);
    assert.equal(r.browserName, "MockChrome/132.0");
    assert.equal(r.targetsCount, 1);
    assert.equal(r.openedFrame, "F1");
    assert.equal(r.domCount, 2);
    assert.equal(r.clicked, true);
    assert.equal(r.filled, true);
    assert.equal(r.evalOk, true);
    assert.ok(r.shotBytes > 0);
    assert.equal(r.shotHasRawImgInVm, false, "_mcp_images must be stripped from VM copy");
    assert.ok(Array.isArray(execRes.data._mcp_images) && execRes.data._mcp_images.length === 1);
    assert.equal(execRes.data._mcp_images[0].mimeType, "image/png");

    // Anti-SSRF: external host must be blocked with SECURITY_VIOLATION
    const ssrfRes = await kernel.execute("Web", { action: "cdp_status", host: "169.254.169.254", port: 9222 });
    assert.equal(ssrfRes.ok, false);
    assert.equal(ssrfRes.error.code, "SECURITY_VIOLATION");
  } finally {
    await kernel.shutdown();
    await mock.close();
  }
});
