import { normalizePhoneNumber } from '../src/modules/auth/phone'

describe('normalizePhoneNumber', () => {
  it.each([
    ['0801 234 5678', '+2348012345678'],
    ['801 234 5678', '+2348012345678'],
    ['2348012345678', '+2348012345678'],
    ['+234 801 234 5678', '+2348012345678'],
    ['+234 +234 801 234 5678', '+2348012345678'],
    ['00234 234 801 234 5678', '+2348012345678'],
    ['+1 (415) 555-0100', '+14155550100'],
  ])('normalizes %s to a single international prefix', (input, expected) => {
    expect(normalizePhoneNumber(input)).toBe(expected)
  })

  it('omits empty optional phone numbers', () => {
    expect(normalizePhoneNumber('')).toBeUndefined()
    expect(normalizePhoneNumber('   ')).toBeUndefined()
  })
})
