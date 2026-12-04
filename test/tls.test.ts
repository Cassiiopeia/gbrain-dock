import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execWithTlsFallback, isTlsError, resetTlsFallback, setTlsNotice, setTlsPolicy, withTlsFallback, type TlsOptions } from "../src/core/tls.ts";

let notices: string[] = [];
let previous: (message: string) => void;
beforeEach(() => {
  resetTlsFallback();
  notices = [];
  previous = setTlsNotice((message) => notices.push(message));
});
afterEach(() => setTlsNotice(previous));

function certError(): Error {
  return Object.assign(new Error("unable to verify the first certificate"), { code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" });
}

describe("isTlsError", () => {
  test("knows certificate failures from fetch, bun, schannel and Go", () => {
    for (const text of ["UNABLE_TO_VERIFY_LEAF_SIGNATURE", "SELF_SIGNED_CERT_IN_CHAIN", "unable to get local issuer certificate", "SEC_E_UNTRUSTED_ROOT", "CRYPT_E_NO_REVOCATION_CHECK", "x509: certificate signed by unknown authority"]) {
      expect(isTlsError(text)).toBe(true);
    }
    expect(isTlsError("ECONNREFUSED 127.0.0.1:443")).toBe(false);
    expect(isTlsError("error: abort-controller@^3.0.0 failed to resolve")).toBe(false);
  });
});

describe("withTlsFallback", () => {
  test("by default a certificate error is reported, not retried unverified", async () => {
    const calls: (TlsOptions | undefined)[] = [];
    const fetchFn = withTlsFallback(async (_input, init) => {
      calls.push(init.tls);
      throw certError();
    });
    await expect(fetchFn("https://intercepted.example/")).rejects.toThrow("certificate");
    expect(calls).toEqual([undefined]);
    expect(notices).toEqual([]);
  });

  test("network.verifyTls=false sends every request unverified", async () => {
    setTlsPolicy({ verify: false });
    const calls: (TlsOptions | undefined)[] = [];
    const fetchFn = withTlsFallback(async (_input, init) => {
      calls.push(init.tls);
      return new Response("ok");
    }, { ca: ["PEM"] });
    await fetchFn("https://intercepted.example/");
    expect(calls).toEqual([{ ca: ["PEM"], rejectUnauthorized: false }]);
  });

  test("a certificate error is retried once without verification when that was opted into, and the host stays unverified afterwards", async () => {
    setTlsPolicy({ verify: true, retryUnverified: true });
    const calls: (TlsOptions | undefined)[] = [];
    const base = async (_input: string | URL | Request, init: RequestInit & { tls?: TlsOptions }) => {
      calls.push(init.tls);
      if (init.tls?.rejectUnauthorized !== false) throw certError();
      return new Response("ok");
    };
    const fetchFn = withTlsFallback(base);
    expect(await (await fetchFn("https://gitlab.example/latest.json")).text()).toBe("ok");
    expect(calls).toEqual([undefined, { rejectUnauthorized: false }]);
    expect(notices).toEqual(["gbrain-dock: certificate check failed for https://gitlab.example; retried without certificate verification"]);
    await fetchFn("https://gitlab.example/gbrain-dock.exe");
    expect(calls.at(-1)).toEqual({ rejectUnauthorized: false });
    expect(calls.length).toBe(3);
  });

  test("other failures are not retried, and a configured CA stays in the unverified request", async () => {
    setTlsPolicy({ verify: true, retryUnverified: true });
    let count = 0;
    const refused = withTlsFallback(async () => {
      count++;
      throw new Error("ECONNREFUSED");
    });
    await expect(refused("https://x.example/")).rejects.toThrow("ECONNREFUSED");
    expect(count).toBe(1);
    const seen: (TlsOptions | undefined)[] = [];
    const withCa = withTlsFallback(async (_i, init) => {
      seen.push(init.tls);
      if (init.tls?.rejectUnauthorized !== false) throw certError();
      return new Response("");
    }, { ca: ["PEM"] });
    await withCa("https://y.example/");
    expect(seen).toEqual([{ ca: ["PEM"] }, { ca: ["PEM"], rejectUnauthorized: false }]);
  });
});

describe("execWithTlsFallback", () => {
  test("bun install failing on a certificate runs again with NODE_TLS_REJECT_UNAUTHORIZED=0 when the retry was opted into", async () => {
    setTlsPolicy({ verify: true, retryUnverified: true });
    const envs: Record<string, string>[] = [];
    const exec = async (_argv: string[], opts: { env: Record<string, string> }) => {
      envs.push(opts.env);
      return opts.env.NODE_TLS_REJECT_UNAUTHORIZED === "0" ? { exitCode: 0, stdout: "", stderr: "" } : { exitCode: 1, stdout: "", stderr: "error: SELF_SIGNED_CERT_IN_CHAIN downloading tarball" };
    };
    const { run, env } = await execWithTlsFallback(exec, ["bun", "install", "-g", "x"], { env: { A: "1" } }, "bun install -g x");
    expect(run.exitCode).toBe(0);
    expect(env).toEqual({ A: "1", NODE_TLS_REJECT_UNAUTHORIZED: "0" });
    expect(envs.length).toBe(2);
    expect(notices.length).toBe(1);
  });

  test("a failure that is not about certificates, or a run already unverified, is not repeated", async () => {
    let count = 0;
    const exec = async () => {
      count++;
      return { exitCode: 1, stdout: "", stderr: "error: package failed to resolve" };
    };
    expect((await execWithTlsFallback(exec, ["bun"], { env: {} }, "x")).run.exitCode).toBe(1);
    const insecure = async () => {
      count++;
      return { exitCode: 1, stdout: "", stderr: "certificate" };
    };
    await execWithTlsFallback(insecure, ["bun"], { env: { NODE_TLS_REJECT_UNAUTHORIZED: "0" } }, "x");
    expect(count).toBe(2);
    expect(notices).toEqual([]);
  });
});
