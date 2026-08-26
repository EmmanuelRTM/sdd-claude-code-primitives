// @vitest-environment jsdom
//
// Task T1 — proves the per-file environment opt-in works while vitest.config.js
// keeps "node" as the default. design.md § Test strategy runs the ui.js DOM
// tests (R1.3, R2.x, R3.2) this way; T8 relies on the mechanism.
//
// The pragma on line 1 above is the only occurrence of that literal in this
// file on purpose: Vitest scans the whole source for it, so repeating it in a
// test name or a comment would keep this suite green with the docblock gone —
// i.e. it could no longer fail for the mechanism it claims to prove.
import { describe, it, expect } from 'vitest';

describe('T1 jsdom per-file opt-in', () => {
  it('exposes a DOM to a file whose line-1 docblock selects the jsdom environment', () => {
    expect(typeof window).toBe('object');
    document.body.innerHTML = '<div id="app"></div>';
    expect(document.querySelector('#app')).not.toBeNull();
  });
});
