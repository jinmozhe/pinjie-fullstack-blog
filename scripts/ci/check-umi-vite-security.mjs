import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const require = createRequire(import.meta.url);
const { parse } = require("yaml");
const pnpmfile = require(resolve(root, ".pnpmfile.cjs"));
const readPackage = pnpmfile.hooks.readPackage;

const transformed = readPackage({
  name: "@umijs/preset-umi",
  version: "4.7.5",
  dependencies: {
    "@umijs/bundler-vite": "4.7.5",
    "@umijs/bundler-webpack": "4.7.5",
  },
});
assert.equal(transformed.dependencies["@umijs/bundler-vite"], undefined);
assert.equal(transformed.dependencies["@umijs/bundler-webpack"], "4.7.5");
assert.throws(
  () => readPackage({ name: "@umijs/preset-umi", version: "4.7.6", dependencies: {} }),
  /Re-evaluate the Webpack-only security patch/,
);

const lockfile = await readFile(resolve(root, "pnpm-lock.yaml"), "utf8");
for (const forbidden of ["'@umijs/bundler-vite@4.7.5':", "vite@4.5.2:"]) {
  assert.equal(lockfile.includes(forbidden), false, `Forbidden dependency remains in pnpm-lock.yaml: ${forbidden}`);
}
const locked = parse(lockfile);
const workspace = parse(await readFile(resolve(root, "pnpm-workspace.yaml"), "utf8"));
for (const name of Object.keys(locked.packages)) {
  assert.doesNotMatch(name, /^(?:vite@6\.4\.[0-5]|react-router(?:-dom)?@6\..*|decode-uri-component@0\.2\.2)$/);
}
for (const entry of ["vite@6.4.6", "react-router@7.18.7", "react-router-dom@7.18.7", "decode-uri-component@0.5.1"]) {
  assert.ok(locked.packages[entry], `Recheck the Umi and Vitest dependencies before changing ${entry}`);
}
for (const key of ["@umijs/renderer-react@4.7.5", "query-string@6.14.1"]) {
  assert.ok(workspace.patchedDependencies[key] && locked.patchedDependencies[key], `Missing ${key} adapter`);
}

// Follow the same package links as Umi. A lockfile entry alone cannot prove a patch was applied.
const admin = createRequire(resolve(root, "apps/admin/package.json"));
const max = createRequire(admin.resolve("@umijs/max/package.json"));
const umi = createRequire(max.resolve("umi/package.json"));
const preset = createRequire(umi.resolve("@umijs/preset-umi/package.json"));
const history = preset("@umijs/history").createMemoryHistory({
  initialEntries: ["/blog/posts/42/edit?q=%E6%96%87%E7%AB%A0"],
});
assert.equal(history.location.query.q, "文章");
const router = preset("react-router-dom");
assert.equal(router.Router, preset("react-router").Router);
const matches = router.matchRoutes([{ path: "/blog/posts/:postId/edit" }], history.location);
assert.equal(matches?.[0].params.postId, "42");
let transition;
const unblock = history.block((next) => { transition = next; });
history.push("/blog/posts");
assert.equal(history.location.pathname, "/blog/posts/42/edit");
unblock();
transition.retry();
assert.equal(history.location.pathname, "/blog/posts");
assert.equal(preset("react-router/package.json").version, "7.18.7");
assert.ok(preset.resolve("react-router/dom"));
for (const owner of [umi, preset]) {
  const renderer = createRequire(owner.resolve("@umijs/renderer-react/package.json"));
  const server = await readFile(renderer.resolve("./dist/server.js"), "utf8");
  assert.ok(server.includes("import { StaticRouter } from 'react-router-dom';"));
  assert.equal(renderer("react-router-dom/package.json").version, "7.18.7");
  assert.equal(typeof renderer("react-router-dom").StaticRouter, "function");
}

const patch = await readFile(resolve(root, "patches", "@umijs__preset-umi@4.7.5.patch"), "utf8");
const aliases = await readFile(preset.resolve("./dist/features/configPlugins/configPlugins.js"), "utf8");
assert.ok(aliases.includes('"react-router/dom": require.resolve("react-router/dom")'));
assert.match(patch, /Umi Vite bundler is disabled because its supported Vite version has known High vulnerabilities/);
assert.match(patch, /-var import_schema = require\("@umijs\/bundler-vite\/dist\/schema"\);/);
assert.match(patch, /-var bundlerVite = .*"@umijs\/bundler-vite"/);

const webpackPatch = await readFile(resolve(root, "patches", "@umijs__bundler-webpack@4.7.5.patch"), "utf8");
assert.match(webpackPatch, /server\.listen\(port, opts\.host/);

process.stdout.write("Umi Webpack-only dependency and loopback policies passed.\n");
