import { strict as assert } from "node:assert";
import { after, before, test } from "node:test";
import { createServer } from "vite";

// Kör sajtens riktiga SSR-omslag med förutsägbara svar från TanStack.
let vite;
let server;
const originalError = console.error;
const originalVercel = process.env.VERCEL;

before(async () => {
  vite = await createServer({
    configFile: false,
    appType: "custom",
    ssr: { noExternal: ["@tanstack/react-start"] },
    server: { middlewareMode: true, hmr: false, watch: null },
    plugins: [
      {
        name: "test-ssr",
        enforce: "pre",
        resolveId(id) {
          if (id === "@tanstack/react-start/server-entry") return "\0test-ssr";
        },
        load(id) {
          if (id === "\0test-ssr") {
            return `export default {
              fetch(request) {
                switch (new URL(request.url).pathname) {
                  case "/fel": throw new Error("Internt testfel");
                  case "/h3": return Response.json({ unhandled: true, message: "HTTPError" }, { status: 500 });
                  default: return new Response("OK", { headers: { "content-type": "text/html" } });
                }
              }
            }`;
          }
        },
      },
    ],
  });
  server = (await vite.ssrLoadModule("/src/server.ts")).default;
});

after(async () => {
  console.error = originalError;
  if (originalVercel === undefined) delete process.env.VERCEL;
  else process.env.VERCEL = originalVercel;
  await vite.close();
});

for (const path of ["/", "/fel", "/h3"]) {
  test("Vercels svarshuvuden och cache för " + path, async (t) => {
    process.env.VERCEL = "1";
    t.mock.method(console, "error", () => {});
    const response = await server.fetch(new Request("https://exempel.test" + path));
    assert.equal(response.status, path === "/" ? 200 : 500);
    assert.match(response.headers.get("content-type"), /text\/html/);
    assert.equal(response.headers.has("vercel-cdn-cache-control"), path === "/");
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(response.headers.get("referrer-policy"), "strict-origin-when-cross-origin");
    assert.equal(
      response.headers.get("permissions-policy"),
      "camera=(), microphone=(), geolocation=()",
    );
    assert.equal(response.headers.get("content-security-policy"), "frame-ancestors 'self'");
    assert.equal(response.headers.get("x-frame-options"), "SAMEORIGIN");
    assert.doesNotMatch(await response.text(), /Internt testfel|HTTPError/);
  });
}

test("Förhandsvisning utanför Vercel kan visas i en ram även vid fel", async (t) => {
  delete process.env.VERCEL;
  t.mock.method(console, "error", () => {});
  const response = await server.fetch(new Request("https://exempel.test/fel"));
  assert.equal(response.status, 500);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.has("content-security-policy"), false);
  assert.equal(response.headers.has("x-frame-options"), false);
});
