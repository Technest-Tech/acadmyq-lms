import assert from 'node:assert/strict'
import { test } from 'node:test'

import { tagged } from './group-tags.js'

const me = ['201555000111:3@s.whatsapp.net', '272056197337188:3@lid']

test('a message that tags nobody says nothing', () => {
  assert.equal(tagged(undefined, me), null)
  assert.equal(tagged([], me), null)
  assert.equal(tagged([null, ''], me), null)
})

test('a tag of this number, by phone or by LID, is for it', () => {
  assert.equal(tagged(['201555000111@s.whatsapp.net'], me), 'me')
  assert.equal(tagged(['272056197337188@lid'], me), 'me')
  assert.equal(tagged(['239762271121606@lid', '272056197337188@lid'], me), 'me')
})

test('a tag of a colleague only is for the colleague', () => {
  assert.equal(tagged(['239762271121606@lid'], me), 'others')
  assert.equal(tagged(['239762271121606@lid'], [undefined, null]), 'others')
})
