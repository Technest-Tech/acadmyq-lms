import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MediaShelf } from './media-shelf.js'

test('keeps a picture until it is asked for', () => {
  const shelf = new MediaShelf<string>()
  shelf.keep('A', 'receipt')
  assert.equal(shelf.get('A'), 'receipt')
  assert.equal(shelf.get('A'), 'receipt')
  assert.equal(shelf.get('B'), null)
})

test('forgets what is older than its time', () => {
  const shelf = new MediaShelf<string>(10, 1000)
  shelf.keep('A', 'old', 0)
  assert.equal(shelf.get('A', 900), 'old')
  assert.equal(shelf.get('A', 1001), null)
  // An old one is also swept when a new one comes in.
  shelf.keep('B', 'old', 0)
  shelf.keep('C', 'new', 5000)
  assert.equal(shelf.size, 1)
})

test('holds only the newest ones', () => {
  const shelf = new MediaShelf<number>(3, 1_000_000)
  for (let i = 1; i <= 5; i++) shelf.keep(`m${i}`, i, i)
  assert.equal(shelf.size, 3)
  assert.equal(shelf.get('m1', 6), null)
  assert.equal(shelf.get('m2', 6), null)
  assert.equal(shelf.get('m5', 6), 5)
})
