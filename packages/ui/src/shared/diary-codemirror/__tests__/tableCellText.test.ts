import { describe, it, expect } from 'vitest'
import { formatTableRow, splitTableRowCells } from '../table/table.model'
import {
  decodeTableCellText,
  encodeTableCellText,
  formatDesktopTableCellDisplay,
  normalizeTableCellDisplay
} from '../table/tableCellText'

describe('tableCellText', () => {
  it('round-trips escaped pipes', () => {
    expect(decodeTableCellText('left \\| right')).toBe('left | right')
    expect(encodeTableCellText('left | right')).toBe('left \\| right')
  })

  it('preserves literal backslashes before pipes without splitting table columns', () => {
    const encoded = encodeTableCellText('a\\|b')
    const parsed = splitTableRowCells(formatTableRow([encoded, 'next']))
    expect(parsed).toEqual([encoded, 'next'])
    expect(decodeTableCellText(parsed[0]!)).toBe('a\\|b')
  })

  it('round-trips line breaks via br markup', () => {
    expect(decodeTableCellText('line one<br />line two')).toBe('line one\nline two')
    expect(encodeTableCellText('line one\nline two')).toBe('line one<br />line two')
  })

  it('normalizes display text to a single line', () => {
    expect(normalizeTableCellDisplay('a<br />b')).toBe('a b')
  })

  it('preserves line breaks for desktop cell display', () => {
    expect(formatDesktopTableCellDisplay('a<br />b')).toBe('a\nb')
  })
})
