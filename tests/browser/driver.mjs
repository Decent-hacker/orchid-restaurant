// Drives the Edge or Chrome already on this computer over its debugging port. No extra packages.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const BROWSERS = [
  process.env.BROWSER_PATH,
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
];
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

export async function openBrowser(profile) {
  const path = BROWSERS.find((entry) => entry && existsSync(entry));
  if (!path) throw new Error("Install Edge or Chrome, or set BROWSER_PATH.");
  const child = spawn(path, ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "about:blank"]);
  const address = await new Promise((resolve, reject) => {
    let log = "";
    child.stderr.on("data", (chunk) => {
      log += chunk;
      const found = /DevTools listening on (ws:\S+)/.exec(log);
      if (found) resolve(found[1]);
    });
    child.on("exit", () => reject(new Error(`The browser did not start.\n${log}`)));
  });
  const socket = new WebSocket(address);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = reject;
  });
  let id = 0;
  const waiting = new Map();
  const listeners = new Map();
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    if (message.id) {
      const { resolve, reject, method } = waiting.get(message.id) ?? {};
      if (!waiting.delete(message.id)) return;
      if (message.error) reject(new Error(`${method}: ${message.error.message}`));
      else resolve(message.result);
    } else listeners.get(message.sessionId)?.(message.method, message.params);
  };
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const own = ++id;
      // Without a limit, one command the browser never answers would hang the whole run in silence.
      const limit = setTimeout(() => waiting.delete(own) && reject(new Error(`${method}: no answer in 25 s`)), 25_000);
      const settle = (finish) => (result) => (clearTimeout(limit), finish(result));
      waiting.set(own, { resolve: settle(resolve), reject: settle(reject), method });
      socket.send(JSON.stringify({ id: own, method, params, sessionId }));
    });
  return {
    version: (await send("Browser.getVersion")).product,
    async page(name, width, height) {
      const { browserContextId } = await send("Target.createBrowserContext");
      const { targetId } = await send("Target.createTarget", { url: "about:blank", browserContextId });
      const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
      const page = new Page(name, (method, params) => send(method, params, sessionId), width);
      listeners.set(sessionId, (method, params) => page.event(method, params));
      await page.start(width, height);
      return page;
    },
    async close() {
      const gone = new Promise((done) => child.once("exit", done));
      await send("Browser.close").catch(() => undefined);
      await Promise.race([gone, pause(3000)]);
    },
  };
}

/** Runs inside every page. Finds things the way a person or a screen reader would. */
function helpers() {
  const clean = (text) => (text ?? "").trim().replace(/\s+/g, " ");
  const shown = (element) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden";
  const name = (element) =>
    clean(
      element.getAttribute("aria-label") ||
        [...(element.labels ?? [])].map((label) => label.textContent).join(" ") ||
        element.textContent ||
        element.title ||
        [...element.querySelectorAll("img[alt]")].map((image) => image.alt).join(" "),
    );
  const scope = (selector) => (selector ? document.querySelector(selector) : document);
  window.__t = {
    clean,
    shown,
    name,
    button: (text, inside) =>
      [...(scope(inside)?.querySelectorAll("button,a,summary") ?? [])].filter(shown).find((element) => name(element).startsWith(text) || clean(element.textContent).startsWith(text)),
    field: (text, inside) =>
      [...(scope(inside)?.querySelectorAll("input,select,textarea") ?? [])].filter(shown).find((element) => name(element).startsWith(text)),
    text: (inside) => clean(scope(inside)?.innerText),
    audit() {
      const found = [];
      const width = document.documentElement.clientWidth;
      if (document.documentElement.scrollWidth > width) found.push(`page scrolls sideways: ${document.documentElement.scrollWidth} > ${width}`);
      const ids = [...document.querySelectorAll("[id]")].map((element) => element.id);
      for (const id of new Set(ids.filter((id, index) => ids.indexOf(id) !== index))) found.push(`duplicate id ${id}`);
      if (document.querySelectorAll("h1").length !== 1) found.push(`${document.querySelectorAll("h1").length} h1 headings`);
      if (!document.documentElement.lang) found.push("no page language");
      for (const element of document.querySelectorAll("button,a[href],input,select,textarea")) if (shown(element) && !name(element)) found.push(`no name: ${element.outerHTML.slice(0, 90)}`);
      for (const image of document.images) if (!image.hasAttribute("alt")) found.push(`no alt: ${image.src}`);
      const modal = document.querySelector("[role=dialog]");
      for (const element of (modal ?? document.body).querySelectorAll("*")) {
        const own = [...element.childNodes].some((node) => node.nodeType === 3 && node.data.trim());
        if (!own || !shown(element) || element.closest("svg,option,:disabled,[aria-hidden=true],.skip-link")) continue;
        const style = getComputedStyle(element);
        if (["hidden", "clip"].includes(style.overflowX) && element.scrollWidth > element.clientWidth + 1 && element.clientWidth > 1) found.push(`cut off: ${clean(element.textContent).slice(0, 40)}`);
        const back = background(element);
        if (!back) continue;
        const ratio = contrast(channels(style.color), back);
        const size = parseFloat(style.fontSize);
        const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
        if (ratio < (large ? 3 : 4.5)) found.push(`contrast ${ratio.toFixed(2)}: ${element.tagName.toLowerCase()}.${element.className} "${clean(element.textContent).slice(0, 30)}" ${style.color} on ${back}`);
      }
      return [...new Set(found)];
    },
  };
  const channels = (color) => (color.match(/[\d.]+/g) ?? []).map(Number);
  function background(element) {
    for (let at = element; at; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (style.backgroundImage !== "none") return null;
      const [r, g, b, a = 1] = channels(style.backgroundColor);
      if (a > 0.98) return [r, g, b];
      if (a > 0 || style.position === "absolute" || style.position === "fixed") return null;
    }
    return [255, 255, 255];
  }
  const light = (color) => {
    const [r, g, b] = color.slice(0, 3).map((value) => (value / 255 <= 0.03928 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (one, two) => {
    const [low, high] = [light(one), light(two)].sort((a, b) => a - b);
    return (high + 0.05) / (low + 0.05);
  };
  new PerformanceObserver((list) => (window.__lcp = list.getEntries().at(-1).startTime)).observe({ type: "largest-contentful-paint", buffered: true });
  window.__cls = 0;
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.__cls += entry.value;
  }).observe({ type: "layout-shift", buffered: true });
}

class Page {
  problems = [];
  requests = [];
  sent = [];
  downloads = [];
  constructor(name, send, width) {
    this.name = name;
    this.send = send;
    this.width = width;
  }
  async start(width, height) {
    for (const domain of ["Page", "Runtime", "Network", "Log"]) await this.send(`${domain}.enable`);
    await this.resize(width, height);
    await this.send("Page.addScriptToEvaluateOnNewDocument", { source: `(${helpers})()` });
  }
  event(method, params) {
    if (method === "Page.javascriptDialogOpening") void this.send("Page.handleJavaScriptDialog", { accept: true });
    if (method === "Page.loadEventFired") this.loaded?.();
    if (method === "Runtime.exceptionThrown") this.problems.push(`exception: ${params.exceptionDetails.exception?.description ?? params.exceptionDetails.text}`);
    if (method === "Runtime.consoleAPICalled" && params.type === "error") this.problems.push(`console: ${params.args.map((arg) => arg.value ?? arg.description).join(" ")}`);
    if (method === "Log.entryAdded" && params.entry.level === "error") this.problems.push(`${params.entry.source}: ${params.entry.text} ${params.entry.url ?? ""}`);
    if (method === "Network.requestWillBeSent" && params.request.method === "POST") this.sent.push(`${params.request.url} ${params.request.postData ?? ""}`);
    if (method === "Network.responseReceived") this.requests.push({ id: params.requestId, url: params.response.url, type: params.type, status: params.response.status, bytes: 0 });
    if (method === "Network.loadingFinished") {
      const request = this.requests.find((entry) => entry.id === params.requestId);
      if (request) request.bytes = params.encodedDataLength;
    }
  }
  resize(width, height = 900) {
    this.width = width;
    void this.send("Emulation.setTouchEmulationEnabled", { enabled: width < 768 });
    return this.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: width < 768 });
  }
  async goto(url) {
    const loaded = this.load();
    const { errorText, loaderId } = await this.send("Page.navigate", { url });
    if (errorText) {
      this.loaded();
      throw new Error(`${url}: ${errorText}`);
    }
    // A new #anchor on the same page has no loader and never fires a load event.
    if (loaderId) await loaded;
    else this.loaded();
    await this.until("document.querySelector('main')", "page content");
  }
  load() {
    return new Promise((done, fail) => {
      const limit = setTimeout(() => fail(new Error(`${this.name}: the page did not finish loading in 25 s`)), 25_000);
      this.loaded = () => (clearTimeout(limit), done());
    });
  }
  async reload() {
    const loaded = this.load();
    await this.send("Page.reload");
    await loaded;
  }
  /** Runs an expression, or a function with arguments, in the page. */
  async run(code, ...args) {
    const expression = typeof code === "function" ? `(${code})(...${JSON.stringify(args)})` : code;
    const { result, exceptionDetails } = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (exceptionDetails) throw new Error(`${this.name}: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`);
    return result.value;
  }
  async until(code, what, ms = 12_000) {
    for (const end = Date.now() + ms; ; ) {
      const value = await this.run(typeof code === "string" ? `!!(${code})` : code).catch(() => false);
      if (value) return value;
      if (Date.now() > end) throw new Error(`${this.name}: waited ${ms / 1000} s for ${what}. Page says: ${(await this.text()).slice(0, 600)}`);
      await pause(60);
    }
  }
  /** Waits for a request the page sends after this call was prepared, so a test never acts on a list that is about to change. */
  async sends(part, act, ms = 12_000) {
    const from = this.sent.length;
    await act();
    for (const end = Date.now() + ms; !this.sent.slice(from).some((entry) => entry.includes(part)); await pause(30))
      if (Date.now() > end) throw new Error(`${this.name}: ${part} was never sent. Sent: ${this.sent.slice(from).join(" | ").slice(0, 400)}`);
  }
  text(inside) {
    return this.run((selector) => window.__t.text(selector ?? "body"), inside ?? null);
  }
  see(text, inside, ms) {
    return this.until(`__t.text(${JSON.stringify(inside ?? "body")})?.toLowerCase().includes(${JSON.stringify(text.toLowerCase())})`, `"${text}"`, ms);
  }
  gone(text, inside) {
    return this.until(`!__t.text(${JSON.stringify(inside ?? "body")})?.toLowerCase().includes(${JSON.stringify(text.toLowerCase())})`, `"${text}" to go away`);
  }
  /** Clicks with the real mouse, so a button that is covered or off screen fails. One that a growing page just pushed away is looked for again. */
  async click(text, inside, times = 1) {
    await this.until(
      `(() => { const b = __t.button(${JSON.stringify(text)}, ${JSON.stringify(inside ?? null)}); return b && !b.disabled })()`,
      `button "${text}"${inside ? ` in ${inside}` : ""}`,
    );
    const find = () => this.run(
      async (wanted, selector) => {
        const element = window.__t.button(wanted, selector);
        element.scrollIntoView({ block: "center", behavior: "instant" });
        await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
        const box = element.getClientRects()[0];
        const x = box.x + box.width / 2;
        const y = box.y + box.height / 2;
        const top = document.elementFromPoint(x, y);
        return { x, y, covered: element.contains(top) || top?.contains(element) ? "" : (top?.outerHTML.slice(0, 120) ?? "nothing there") };
      },
      text,
      inside ?? null,
    );
    let spot = await find();
    for (const end = Date.now() + 3000; spot.covered === "nothing there" && Date.now() < end; spot = await find()) await pause(60);
    if (spot.covered) throw new Error(`${this.name}: "${text}" is covered by ${spot.covered}`);
    if (this.width < 768) {
      // Phones are tapped with a finger, not clicked.
      for (let count = 1; count <= times; count++) {
        await this.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: spot.x, y: spot.y }] });
        await this.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      }
      return;
    }
    for (let count = 1; count <= times; count++)
      for (const type of ["mousePressed", "mouseReleased"]) await this.send("Input.dispatchMouseEvent", { type, x: spot.x, y: spot.y, button: "left", clickCount: count });
  }
  async fill(label, value, inside) {
    await this.until(`__t.field(${JSON.stringify(label)}, ${JSON.stringify(inside ?? null)})?.disabled === false`, `field "${label}"`);
    const typed = await this.run(
      (wanted, selector, next) => {
        const element = window.__t.field(wanted, selector);
        element.focus();
        if (element instanceof HTMLInputElement && ["text", "tel", "email", "search", "password", ""].includes(element.type)) return element.select(), true;
        if (element instanceof HTMLTextAreaElement) return element.select(), true;
        if (["checkbox", "radio"].includes(element.type)) return element.checked !== next && element.click(), false;
        const option = element instanceof HTMLSelectElement && [...element.options].find((entry) => entry.value === String(next) || window.__t.clean(entry.textContent) === next);
        if (element instanceof HTMLSelectElement && !option) throw new Error(`No option ${next} in ${wanted}`);
        const type = element instanceof HTMLSelectElement ? HTMLSelectElement : HTMLInputElement;
        Object.getOwnPropertyDescriptor(type.prototype, "value").set.call(element, option ? option.value : next);
        element.dispatchEvent(new Event(option ? "change" : "input", { bubbles: true }));
        return false;
      },
      label,
      inside ?? null,
      value,
    );
    if (typed) await this.send("Input.insertText", { text: String(value) });
  }
  async key(key, modifiers = 0) {
    const codes = { Tab: 9, Escape: 27, Enter: 13, " ": 32 };
    const event = { key, code: key === " " ? "Space" : key, windowsVirtualKeyCode: codes[key], modifiers };
    await this.send("Input.dispatchKeyEvent", { type: "keyDown", ...event, ...(key === "Enter" && { text: "\r" }), ...(key === " " && { text: " " }) });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", ...event });
  }
  focused() {
    return this.run(() => window.__t.name(document.activeElement) || document.activeElement.tagName);
  }
  offline(offline) {
    return this.network(offline ? { offline: true } : {});
  }
  network({ offline = false, latency = 0, kilobits = 0 }) {
    const rate = kilobits ? (kilobits * 1024) / 8 : -1;
    return this.send("Network.emulateNetworkConditions", { offline, latency, downloadThroughput: rate, uploadThroughput: rate });
  }
  async screenshot(file) {
    const { data } = await this.send("Page.captureScreenshot", { format: "jpeg", quality: 60 });
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, Buffer.from(data, "base64"));
  }
  async pdf(file) {
    const { data } = await this.send("Page.printToPDF", { preferCSSPageSize: false, printBackground: true, paperWidth: 8.27, paperHeight: 11.69 });
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, Buffer.from(data, "base64"));
  }
  async printView(file) {
    await this.send("Emulation.setEmulatedMedia", { media: "print" });
    await this.screenshot(file);
    const visible = await this.text();
    await this.send("Emulation.setEmulatedMedia", { media: "" });
    return visible;
  }
}
