import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL('../../' + path, import.meta.url), 'utf8');
test("client/src/components/playground/liquid-composer.tsx: aria-label={placeholder}", () => assert.ok(read("client/src/components/playground/liquid-composer.tsx").includes("aria-label={placeholder}")));
test("client/src/components/playground/liquid-composer.tsx: focus-visible:outline-offset-2 focus-visible:outline-ring", () => assert.ok(read("client/src/components/playground/liquid-composer.tsx").includes("focus-visible:outline-offset-2 focus-visible:outline-ring")));
test("client/src/components/token-usage-bar.tsx: const legendId = useId()", () => assert.ok(read("client/src/components/token-usage-bar.tsx").includes("const legendId = useId()")));
test("client/src/components/token-usage-bar.tsx: id={legendId}", () => assert.ok(read("client/src/components/token-usage-bar.tsx").includes("id={legendId}")));
test("client/src/components/token-usage-bar.tsx: aria-expanded={expanded}", () => assert.ok(read("client/src/components/token-usage-bar.tsx").includes("aria-expanded={expanded}")));
test("client/src/components/token-usage-bar.tsx: aria-controls={legendId}", () => assert.ok(read("client/src/components/token-usage-bar.tsx").includes("aria-controls={legendId}")));
test("client/src/components/token-usage-bar.tsx: motion-reduce:transition-none", () => assert.ok(read("client/src/components/token-usage-bar.tsx").includes("motion-reduce:transition-none")));
test("client/src/components/playground/liquid-composer.tsx: focus-visible:outline-solid", () => assert.ok(read("client/src/components/playground/liquid-composer.tsx").includes("focus-visible:outline-solid")));
