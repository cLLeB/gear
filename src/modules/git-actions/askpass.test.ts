import { expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

import { type AskpassQuestion, describeAskpass } from "./askpass";

const q = (kind: AskpassQuestion["kind"], prompt: string) => describeAskpass({ id: 1, kind, prompt, what: "git push", again: false });

it("says what is asked for, and where", () => {
  expect(q("text", "Username for 'https://github.com': ")).toMatchObject({ title: "Sign in to github.com", field: "User name" });
  const pw = q("secret", "Password for 'https://me%40x.org@github.com': ");
  expect(pw).toMatchObject({ title: "Sign in to github.com", field: "Password or token" });
  expect(pw.detail).toContain("me@x.org");
  expect(pw.hint).toContain("access token");
  expect(q("secret", "Password for 'https://git.example.org': ").hint).toBeUndefined();
  expect(q("secret", "Enter passphrase for key '/home/me/.ssh/id_ed25519': ")).toMatchObject({ title: "Unlock your SSH key", detail: "/home/me/.ssh/id_ed25519" });
  expect(q("secret", 'Enter passphrase for "C:/Users/me/.ssh/id_rsa": ').detail).toBe("C:/Users/me/.ssh/id_rsa");
});

it("shows the key of a new server without the yes/no text", () => {
  const c = q("confirm", "The authenticity of host 'example.org (1.2.3.4)' can't be established.\nED25519 key fingerprint is SHA256:abc.\nAre you sure you want to continue connecting (yes/no/[fingerprint])? ");
  expect(c.title).toBe("Connect to example.org for the first time?");
  expect(c.detail).toContain("SHA256:abc");
  expect(c.detail).not.toContain("yes/no");
});

it("shows anything else as it was asked", () => {
  expect(q("secret", "Enter PIN for token: ")).toMatchObject({ title: "git push asks", detail: "Enter PIN for token: " });
});
