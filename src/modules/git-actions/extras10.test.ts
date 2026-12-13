import { describe, expect, it } from "vitest";
import { diagnoseAuth, parseRemoteUrl, switchProtocol } from "./extras10";

describe("parseRemoteUrl", () => {
  it("reads https, ssh:// and scp-style remotes", () => {
    expect(parseRemoteUrl("https://github.com/cLLeB/gear.git")).toEqual({ host: "github.com", owner: "cLLeB", repo: "gear", protocol: "https" });
    expect(parseRemoteUrl("https://token@github.com/a/b")).toMatchObject({ owner: "a", repo: "b" });
    expect(parseRemoteUrl("git@github.com:cLLeB/gear.git")).toEqual({ host: "github.com", owner: "cLLeB", repo: "gear", protocol: "ssh" });
    expect(parseRemoteUrl("ssh://git@gitlab.com:2222/grp/proj.git")).toEqual({ host: "gitlab.com", owner: "grp", repo: "proj", protocol: "ssh" });
    expect(parseRemoteUrl("/srv/repos/x.git")).toBeNull();
  });

  it("switches protocol", () => {
    expect(switchProtocol(parseRemoteUrl("https://github.com/a/b.git")!)).toBe("git@github.com:a/b.git");
    expect(switchProtocol(parseRemoteUrl("git@github.com:a/b.git")!)).toBe("https://github.com/a/b.git");
  });
});

describe("diagnoseAuth", () => {
  const https = parseRemoteUrl("https://github.com/a/b.git")!;
  const ssh = parseRemoteUrl("git@github.com:a/b.git")!;

  it("is fine when ls-remote works", () => {
    expect(diagnoseAuth(https, true, "", "", null, "")).toBe("ok");
  });

  it("explains HTTPS failures", () => {
    expect(diagnoseAuth(https, false, "fatal: could not read Username", "", true, "")).toBe("https-no-helper");
    expect(diagnoseAuth(https, false, "fatal: Authentication failed", "manager", false, "")).toBe("https-gh-logged-out");
  });

  it("explains SSH failures", () => {
    expect(diagnoseAuth(ssh, false, "git@github.com: Permission denied (publickey).", "", null, "")).toBe("ssh-denied");
    expect(diagnoseAuth(ssh, false, "Host key verification failed.", "", null, "")).toBe("ssh-host-unknown");
  });
});
