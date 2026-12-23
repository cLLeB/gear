import { beforeEach, expect, test } from "vitest";
import { currentView, expectAgentPage, hostOf, isLocalHost, keepsOpen, resetViews, shotOf, takeAgentPage, viewClosed, viewEvent, viewOpened, viewShown } from "./agentBrowser";

beforeEach(resetViews);

test("the page in front is the one last opened or shown", () => {
  viewOpened({ tabId: 1, key: "a", url: "http://localhost:3000/" });
  viewOpened({ tabId: 2, key: "b", url: "https://x.test/" });
  expect(currentView()?.key).toBe("b");
  viewShown("a");
  expect(currentView()?.key).toBe("a");
  viewEvent({ kind: "navigated", key: "a", url: "http://localhost:3000/next" });
  expect(currentView()).toMatchObject({ url: "http://localhost:3000/next", loading: true });
  viewEvent({ kind: "loaded", key: "a", url: "http://localhost:3000/next" });
  expect(currentView()?.loading).toBe(false);
  viewClosed("a");
  expect(currentView()?.key).toBe("b");
  expect(keepsOpen("b")).toBe(false);
});

test("only this computer counts as local", () => {
  for (const h of ["localhost", "localhost:5173", "127.0.0.1:80", "app.localhost:3000", "[::1]:8080"]) expect(isLocalHost(h), h).toBe(true);
  for (const h of ["example.com", "localhost.evil.com", "127.0.0.1.evil.com", "192.168.1.4", "notlocalhost"]) expect(isLocalHost(h), h).toBe(false);
  expect(hostOf("file:///etc/passwd")).toBeNull();
  expect(hostOf("https://user@evil.com:8443/x")).toBe("evil.com:8443");
});

test("an address the agent opens is recognised once", () => {
  expectAgentPage("http://localhost:3000/");
  expect(takeAgentPage("http://localhost:3000")).toBe(true);
  expect(takeAgentPage("http://localhost:3000")).toBe(false);
});

test("pictures are shrunk to what a model takes", () => {
  expect(shotOf({ x: 0, y: 0, width: 640, height: 400, dpr: 2 }).scale).toBe(1);
  expect(shotOf({ x: 0, y: 0, width: 1920, height: 1000, dpr: 2 }).scale).toBeCloseTo(0.333, 3);
  expect(shotOf({ x: 0, y: 0, width: 800, height: 6000, dpr: 1 }).scale).toBe(0.4);
});
