import test from 'node:test'
import assert from 'node:assert/strict'
import { countPositive } from './count.mjs'
test('mixed inputs', () => assert.equal(countPositive([-2, 1, 3, Infinity, '3']), 2))
test('excludes both signed zeros but counts the smallest positive number', () => {
  assert.equal(countPositive([0, -0, Number.MIN_VALUE]), 1)
})
