import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { isPrivateHost, expandIPv6, guardedFetch, PrivateRedirectError } from "../../src/crawl/privateHost.js";

const host = (u: string) => new URL(u).hostname;

test("isPrivateHost: IPv4 rules unchanged", () => {
  for (const h of ["localhost", "a.localhost", "127.0.0.1", "127.9.9.9", "10.1.2.3", "0.0.0.0", "192.168.1.20", "172.16.0.1", "172.31.255.255", "169.254.169.254", "100.64.0.1", "100.127.0.1"])
    assert.ok(isPrivateHost(h), h);
  for (const h of ["example.com", "8.8.8.8", "172.32.0.1", "172.15.0.1", "192.169.0.1", "100.128.0.1", "100.63.0.1", "localhost.example.com", "11.0.0.1"])
    assert.ok(!isPrivateHost(h), h);
});

test("isPrivateHost: IPv4-mapped IPv6, dotted and WHATWG hex", () => {
  assert.equal(host("http://[::ffff:127.0.0.1]/"), "[::ffff:7f00:1]", "the URL parser writes it in hex");
  for (const u of ["http://[::ffff:127.0.0.1]/", "http://[::ffff:10.0.0.5]/", "http://[::ffff:192.168.1.1]/", "http://[::ffff:172.20.0.1]/",
    "http://[::ffff:169.254.169.254]/", "http://[::ffff:100.64.0.1]/", "http://[::ffff:0.0.0.0]/", "http://[0:0:0:0:0:ffff:7f00:1]/"])
    assert.ok(isPrivateHost(host(u)), u);
  for (const h of ["::ffff:127.0.0.1", "[::ffff:7f00:1]", "::FFFF:A00:1", "::ffff:c0a8:101", "::ffff:ac10:1", "::ffff:a9fe:a9fe"]) assert.ok(isPrivateHost(h), h);
  assert.ok(!isPrivateHost(host("http://[::ffff:8.8.8.8]/")));
  assert.ok(!isPrivateHost("::ffff:808:808"));
  assert.ok(!isPrivateHost("::ffff:ac20:1"), "172.32.0.1");
});

test("isPrivateHost: IPv4-compatible, SIIT and NAT64", () => {
  for (const h of ["::127.0.0.1", "::7f00:1", "::a00:1", "::", "::1", "[::1]", "::ffff:0:7f00:1", "64:ff9b::127.0.0.1", "64:ff9b::7f00:1", "64:ff9b::c0a8:1", "64:ff9b:1::1"])
    assert.ok(isPrivateHost(h), h);
  assert.ok(isPrivateHost(host("http://[64:ff9b::10.0.0.1]/")));
  assert.ok(isPrivateHost(host("http://[::127.0.0.1]/")));
  for (const h of ["::8.8.8.8", "::808:808", "64:ff9b::8.8.8.8", "64:ff9b::808:808", "2001:4860:4860::8888", "2606:4700::1"]) assert.ok(!isPrivateHost(h), h);
});

test("isPrivateHost: IPv6 local ranges", () => {
  for (const h of ["fc00::1", "fd12:3456::1", "fe80::1", "febf::1", "fec0::1", "[fe80::1%25eth0]"]) assert.ok(isPrivateHost(h), h);});

test("expandIPv6", () => {
  assert.deepEqual(expandIPv6("::1"), [0, 0, 0, 0, 0, 0, 0, 1]);
  assert.deepEqual(expandIPv6("::ffff:127.0.0.1"), [0, 0, 0, 0, 0, 0xffff, 0x7f00, 1]);
  assert.equal(expandIPv6("1::2::3"), null);
  assert.equal(expandIPv6("1:2:3:4:5:6:7:8:9"), null);
  assert.equal(expandIPv6("example.com"), null);
});

test("guardedFetch: a public start may not reach a private hop; a private start is untouched", async () => {
  const s = createServer((req, res) => {
    if (req.url === "/to-mapped") { res.writeHead(302, { location: `http://[::ffff:127.0.0.1]:${port}/end` }); return res.end(); }
    if (req.url === "/hop") { res.writeHead(301, { location: "/end" }); return res.end(); }
    res.writeHead(200, { "content-type": "text/plain" }); res.end("ok");
  });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", () => r()));
  const port = (s.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;
  try {
    // A site the person typed on localhost: redirects inside it are followed, exactly as before
    const ok = await guardedFetch(`${base}/hop`);
    assert.equal(ok.res.status, 200);
    assert.equal(ok.finalUrl, `${base}/end`);
    // The same request when the trusted origin is a public site: the private address is refused before any request
    await assert.rejects(guardedFetch(`${base}/hop`, { trustFrom: "https://example.com/" }), PrivateRedirectError);
    await assert.rejects(guardedFetch(`http://[::ffff:7f00:1]:${port}/`, { trustFrom: "https://example.com/" }), PrivateRedirectError);
  } finally { s.close(); }
});
