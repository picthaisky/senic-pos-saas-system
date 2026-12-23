import { amountInput, changeOf, quickAmounts, receivedOf } from './cash'

describe('change', () => {
  it('is exact to the satang', () => {
    expect(changeOf(500, 335.82)).toBe(164.18)
    expect(changeOf(0.3, 0.1)).toBe(0.2)
    expect(changeOf(300, 335.82)).toBe(-35.82)
  })

  it('offers the notes a customer may hand over, never less than the bill', () => {
    expect(quickAmounts(137)).toEqual([140, 150, 200, 500, 1000])
    expect(quickAmounts(335.82)).toEqual([340, 350, 400, 500, 1000])
    // The bill itself is the button "exact".
    expect(quickAmounts(100)).toEqual([500, 1000])
    expect(quickAmounts(1200)).toEqual([1500, 2000])
    expect(quickAmounts(0)).toEqual([])
  })

  it('takes amounts and no barcodes', () => {
    expect(amountInput('1,250.50')).toBe('1250.50')
    expect(amountInput('12.345')).toBeNull()
    expect(amountInput('8850000000001')).toBeNull()
    expect(amountInput('-5')).toBeNull()
    expect(receivedOf('')).toBeNull()
    expect(receivedOf('.')).toBeNull()
    expect(receivedOf('0')).toBe(0)
  })
})
