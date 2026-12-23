import { expect, it } from 'vitest';
import { refusalCode } from './refusalCode';
import { findRefusal, refusalCode as scriptCode } from '../../scripts/find-refusal.mjs';

const frozenPrice = 'A published service cycle keeps its frozen price terms.';

it('gives each rule message a short fixed code and carries none of its text', () => {
  expect(refusalCode(frozenPrice)).toMatch(/^[0-9a-f]{8}$/);
  expect(refusalCode(` ${frozenPrice} `)).toBe(refusalCode(frozenPrice));
  expect(refusalCode('Reopen the closed project before modifying its tasks.')).not.toBe(refusalCode(frozenPrice));
  expect(refusalCode('')).toBeUndefined();
  expect(refusalCode(undefined)).toBeUndefined();
});

it('is resolved back to the rule by the lookup script', () => {
  expect(scriptCode(frozenPrice)).toBe(refusalCode(frozenPrice));
  expect(findRefusal(refusalCode(frozenPrice)).map((match: { message: string }) => match.message)).toEqual([frozenPrice]);
});
