import { EditorState } from '@codemirror/state'
import * as fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  formatTableRow,
  parseTableFromDoc,
  serializeTable,
  splitTableRowCells,
  type ParsedTable
} from '../table/table.model'
import {
  addTableColumnMarkdown,
  addTableRowMarkdown,
  deleteTableColumnMarkdown,
  deleteTableRowMarkdown,
  moveTableColumnMarkdown,
  moveTableRowMarkdown,
  readTableAlignmentsFromDoc,
  setColumnAlignmentMarkdown,
  sortTableByColumnMarkdown,
  updateTableCellMarkdown
} from '../table/table.ops'
import { decodeTableCellText, encodeTableCellText } from '../table/tableCellText'
import {
  maybeParseClipboardGrid,
  mergeEncodedRowsIntoGrid,
  mergeGridIntoSection,
  sliceSectionAsMarkdown,
  tableGridFromParsed,
  type ColumnAlignment
} from '../table/tableGridModel'
import { TableSection } from '../table/tableSection'
import { getPbtParams } from './pbt.helper'

const alignmentArb: fc.Arbitrary<ColumnAlignment> = fc.constantFrom(
  'none',
  'left',
  'center',
  'right'
)

// 贴近用户真实输入的单元格文本（含中文、数字、管道符、反斜杠、多行换行）
const plainCellTextArb = fc
  .array(
    fc.constantFrom('Alpha', 'Beta', '白守', '123', 'a|b', 'a\\b', 'a\\|b', 'path\\', 'x y', ''),
    { minLength: 1, maxLength: 3 }
  )
  .map((parts) => parts.join('\n'))

const encodedCellArb = plainCellTextArb.map((text) => encodeTableCellText(text))

function parseMarkdownTable(markdown: string): { state: EditorState; table: ParsedTable } {
  const state = EditorState.create({ doc: markdown })
  const lastLine = state.doc.line(state.doc.lines)
  const table = parseTableFromDoc(state.doc, 0, lastLine.to)
  expect(table).not.toBeNull()
  return { state, table: table! }
}

/** `encodeTableCellText` 自身的规范化规则：去掉每行首尾空白并丢弃非唯一空行 */
function expectedNormalizedPlainText(raw: string): string {
  return raw
    .split('\n')
    .map((line) => line.trim())
    .filter((line, index, lines) => line.length > 0 || (index === 0 && lines.length === 1))
    .join('\n')
    .trim()
}

describe('tableCellText & table.model (property-based)', () => {
  it('preserves column count and cell semantics when encoding cells into a Markdown table row and splitting back', () => {
    fc.assert(
      fc.property(fc.array(plainCellTextArb, { minLength: 1, maxLength: 6 }), (plainCells) => {
        const encoded = plainCells.map((cell) => encodeTableCellText(cell))
        const rowMd = formatTableRow(encoded)
        const parsedCells = splitTableRowCells(rowMd)

        // 任何单元格内容（含 |、\、\|、换行）都不能劈裂出额外列或吞掉列
        expect(parsedCells).toHaveLength(plainCells.length)

        const decoded = parsedCells.map((cell) => decodeTableCellText(cell))
        expect(decoded).toEqual(plainCells.map(expectedNormalizedPlainText))
      }),
      getPbtParams({ numRuns: 150 })
    )
  })

  it('round-trips serializeTable -> parseTableFromDoc -> alignments across arbitrary dimensions and prettify modes', () => {
    const tableSpecArb = fc.integer({ min: 1, max: 6 }).chain((colCount) =>
      fc.record({
        header: fc.array(encodedCellArb, { minLength: colCount, maxLength: colCount }),
        body: fc.array(fc.array(encodedCellArb, { minLength: colCount, maxLength: colCount }), {
          minLength: 0,
          maxLength: 6
        }),
        alignments: fc.array(alignmentArb, { minLength: colCount, maxLength: colCount }),
        prettify: fc.boolean()
      })
    )

    fc.assert(
      fc.property(tableSpecArb, ({ header, body, alignments, prettify }) => {
        const md = serializeTable(header, body, alignments, { prettify })
        const { state, table } = parseMarkdownTable(md)

        expect(table.columnCount).toBe(header.length)
        expect(table.header.cells).toEqual(header)
        expect(table.bodyRows.map((row) => row.cells)).toEqual(body)
        expect(readTableAlignmentsFromDoc(table, state.doc)).toEqual(alignments)

        // 规范化后再次序列化应幂等
        const canonical = serializeTable(
          table.header.cells,
          table.bodyRows.map((r) => r.cells),
          readTableAlignmentsFromDoc(table, state.doc)
        )
        const { state: state2, table: table2 } = parseMarkdownTable(canonical)
        expect(table2.header.cells).toEqual(header)
        expect(table2.bodyRows.map((r) => r.cells)).toEqual(body)
        expect(readTableAlignmentsFromDoc(table2, state2.doc)).toEqual(alignments)
      }),
      getPbtParams({ numRuns: 100 })
    )
  })

  it('round-trips sub-table clipboard copy and paste without double-escaping cell pipes', () => {
    const gridSpecArb = fc.integer({ min: 2, max: 4 }).chain((colCount) =>
      fc.record({
        header: fc.array(encodedCellArb, { minLength: colCount, maxLength: colCount }),
        body: fc.array(fc.array(encodedCellArb, { minLength: colCount, maxLength: colCount }), {
          minLength: 1,
          maxLength: 4
        })
      })
    )

    fc.assert(
      fc.property(gridSpecArb, ({ header, body }) => {
        const md = serializeTable(header, body)
        const { table } = parseMarkdownTable(md)
        const grid = tableGridFromParsed(table)
        const section = TableSection.of(
          { start: -1, endExclusive: body.length },
          { start: 0, endExclusive: header.length }
        )
        const copiedMd = sliceSectionAsMarkdown(grid, section)
        const parsedClipboard = maybeParseClipboardGrid(copiedMd)
        expect(parsedClipboard).not.toBeNull()

        const target = tableGridFromParsed(
          parseMarkdownTable(
            serializeTable(
              Array.from({ length: header.length }, () => ''),
              Array.from({ length: body.length }, () =>
                Array.from({ length: header.length }, () => '')
              )
            )
          ).table
        )
        mergeEncodedRowsIntoGrid(target, [parsedClipboard!.header, ...parsedClipboard!.rows], {
          row: -1,
          col: 0
        })

        expect(target.header.map(decodeTableCellText)).toEqual(header.map(decodeTableCellText))
        expect(target.rows.map((r) => r.map(decodeTableCellText))).toEqual(
          body.map((r) => r.map(decodeTableCellText))
        )

        const mobileTarget = tableGridFromParsed(
          parseMarkdownTable(
            serializeTable(
              Array.from({ length: header.length }, () => ''),
              Array.from({ length: body.length }, () =>
                Array.from({ length: header.length }, () => '')
              )
            )
          ).table
        )
        mergeGridIntoSection(mobileTarget, parsedClipboard!, { row: -1, col: 0 })
        expect(mobileTarget.header.map(decodeTableCellText)).toEqual(
          header.map(decodeTableCellText)
        )
        expect(mobileTarget.rows.map((r) => r.map(decodeTableCellText))).toEqual(
          body.map((r) => r.map(decodeTableCellText))
        )
      }),
      getPbtParams()
    )
  })
})

type TableRefModel = {
  header: string[]
  body: string[][]
  alignments: ColumnAlignment[]
}

type TableSystem = {
  state: EditorState
  table: ParsedTable
}

function assertTableMatchesModel(real: TableSystem, model: TableRefModel): void {
  expect(real.table.columnCount).toBe(model.header.length)
  expect(real.table.header.cells).toEqual(model.header)
  expect(real.table.bodyRows.map((r) => r.cells)).toEqual(model.body)
  expect(readTableAlignmentsFromDoc(real.table, real.state.doc)).toEqual(model.alignments)
}

function applyNextMarkdown(real: TableSystem, nextMarkdown: string): void {
  const parsed = parseMarkdownTable(nextMarkdown)
  real.state = parsed.state
  real.table = parsed.table
}

class AddColCmd implements fc.Command<TableRefModel, TableSystem> {
  constructor(readonly posRatio: number) {}
  check = (m: Readonly<TableRefModel>) => m.header.length < 8
  run(m: TableRefModel, r: TableSystem): void {
    const idx = Math.floor(this.posRatio * (m.header.length + 1))
    const md = addTableColumnMarkdown(r.table, idx)
    m.header.splice(idx, 0, '')
    for (const row of m.body) row.splice(idx, 0, '')
    m.alignments = Array.from({ length: m.header.length }, () => 'none')
    applyNextMarkdown(r, md)
    assertTableMatchesModel(r, m)
  }
  toString = () => `AddCol(${this.posRatio.toFixed(2)})`
}

class AddRowCmd implements fc.Command<TableRefModel, TableSystem> {
  constructor(readonly posRatio: number) {}
  check = (m: Readonly<TableRefModel>) => m.body.length < 10
  run(m: TableRefModel, r: TableSystem): void {
    const idx = Math.floor(this.posRatio * (m.body.length + 1))
    const md = addTableRowMarkdown(r.table, idx)
    m.body.splice(
      idx,
      0,
      Array.from({ length: m.header.length }, () => '')
    )
    m.alignments = Array.from({ length: m.header.length }, () => 'none')
    applyNextMarkdown(r, md)
    assertTableMatchesModel(r, m)
  }
  toString = () => `AddRow(${this.posRatio.toFixed(2)})`
}

class DeleteColCmd implements fc.Command<TableRefModel, TableSystem> {
  constructor(readonly idxSeed: number) {}
  check = () => true
  run(m: TableRefModel, r: TableSystem): void {
    const idx = this.idxSeed % m.header.length
    const md = deleteTableColumnMarkdown(r.table, idx)
    if (m.header.length <= 1) {
      expect(md).toBeNull()
      return
    }
    expect(md).not.toBeNull()
    m.header.splice(idx, 1)
    for (const row of m.body) row.splice(idx, 1)
    m.alignments = Array.from({ length: m.header.length }, () => 'none')
    applyNextMarkdown(r, md!)
    assertTableMatchesModel(r, m)
  }
  toString = () => `DeleteCol(${this.idxSeed})`
}

class DeleteRowCmd implements fc.Command<TableRefModel, TableSystem> {
  constructor(readonly idxSeed: number) {}
  check = (m: Readonly<TableRefModel>) => m.body.length > 0
  run(m: TableRefModel, r: TableSystem): void {
    const idx = this.idxSeed % m.body.length
    const md = deleteTableRowMarkdown(r.table, idx)
    expect(md).not.toBeNull()
    m.body.splice(idx, 1)
    m.alignments = Array.from({ length: m.header.length }, () => 'none')
    applyNextMarkdown(r, md!)
    assertTableMatchesModel(r, m)
  }
  toString = () => `DeleteRow(${this.idxSeed})`
}

class MoveColCmd implements fc.Command<TableRefModel, TableSystem> {
  constructor(
    readonly fromSeed: number,
    readonly toSeed: number
  ) {}
  check = (m: Readonly<TableRefModel>) => m.header.length >= 2
  run(m: TableRefModel, r: TableSystem): void {
    const from = this.fromSeed % m.header.length
    const to = this.toSeed % m.header.length
    const md = moveTableColumnMarkdown(r.table, from, to)
    expect(md).not.toBeNull()
    if (from !== to) {
      const [h] = m.header.splice(from, 1)
      m.header.splice(to, 0, h!)
      for (const row of m.body) {
        const [cell] = row.splice(from, 1)
        row.splice(to, 0, cell ?? '')
      }
    }
    m.alignments = Array.from({ length: m.header.length }, () => 'none')
    applyNextMarkdown(r, md!)
    assertTableMatchesModel(r, m)
  }
  toString = () => `MoveCol(${this.fromSeed},${this.toSeed})`
}

class MoveRowCmd implements fc.Command<TableRefModel, TableSystem> {
  constructor(
    readonly fromSeed: number,
    readonly toSeed: number
  ) {}
  check = (m: Readonly<TableRefModel>) => m.body.length >= 2
  run(m: TableRefModel, r: TableSystem): void {
    const from = this.fromSeed % m.body.length
    const to = this.toSeed % m.body.length
    const md = moveTableRowMarkdown(r.table, from, to)
    expect(md).not.toBeNull()
    if (from !== to) {
      const [row] = m.body.splice(from, 1)
      m.body.splice(to, 0, row!)
    }
    m.alignments = Array.from({ length: m.header.length }, () => 'none')
    applyNextMarkdown(r, md!)
    assertTableMatchesModel(r, m)
  }
  toString = () => `MoveRow(${this.fromSeed},${this.toSeed})`
}

class UpdateCellCmd implements fc.Command<TableRefModel, TableSystem> {
  constructor(
    readonly rowPick: number,
    readonly colSeed: number,
    readonly plainText: string
  ) {}
  check = () => true
  run(m: TableRefModel, r: TableSystem): void {
    const col = this.colSeed % m.header.length
    const row = m.body.length === 0 ? -1 : (this.rowPick % (m.body.length + 1)) - 1
    const encoded = encodeTableCellText(this.plainText)
    const md = updateTableCellMarkdown(r.table, row, col, encoded)
    expect(md).not.toBeNull()
    if (row === -1) {
      m.header[col] = encoded
    } else {
      m.body[row]![col] = encoded
    }
    m.alignments = Array.from({ length: m.header.length }, () => 'none')
    applyNextMarkdown(r, md!)
    assertTableMatchesModel(r, m)
  }
  toString = () => `UpdateCell(${this.rowPick},${this.colSeed},${JSON.stringify(this.plainText)})`
}

class SetAlignCmd implements fc.Command<TableRefModel, TableSystem> {
  constructor(
    readonly colSeed: number,
    readonly align: ColumnAlignment
  ) {}
  check = () => true
  run(m: TableRefModel, r: TableSystem): void {
    const col = this.colSeed % m.header.length
    const md = setColumnAlignmentMarkdown(r.table, r.state.doc, col, this.align)
    expect(md).not.toBeNull()
    m.alignments[col] = this.align
    applyNextMarkdown(r, md!)
    assertTableMatchesModel(r, m)
  }
  toString = () => `SetAlign(${this.colSeed},${this.align})`
}

class SortByColCmd implements fc.Command<TableRefModel, TableSystem> {
  constructor(
    readonly colSeed: number,
    readonly ascending: boolean
  ) {}
  check = (m: Readonly<TableRefModel>) => m.body.length >= 2
  run(m: TableRefModel, r: TableSystem): void {
    const col = this.colSeed % m.header.length
    const md = sortTableByColumnMarkdown(r.table, r.state.doc, col, this.ascending)
    expect(md).not.toBeNull()
    m.body.sort((a, b) => {
      const av = (a[col] ?? '').toLowerCase()
      const bv = (b[col] ?? '').toLowerCase()
      const cmp = av.localeCompare(bv, undefined, { numeric: true })
      return this.ascending ? cmp : -cmp
    })
    applyNextMarkdown(r, md!)
    assertTableMatchesModel(r, m)
  }
  toString = () => `SortByCol(${this.colSeed},${this.ascending})`
}

describe('table.ops state-machine model (property-based)', () => {
  it('stays consistent with 2D reference model across arbitrary sequences of table operations', () => {
    const allCommands = [
      fc.double({ min: 0, max: 0.999, noNaN: true }).map((r) => new AddColCmd(r)),
      fc.double({ min: 0, max: 0.999, noNaN: true }).map((r) => new AddRowCmd(r)),
      fc.nat(20).map((i) => new DeleteColCmd(i)),
      fc.nat(20).map((i) => new DeleteRowCmd(i)),
      fc.tuple(fc.nat(20), fc.nat(20)).map(([a, b]) => new MoveColCmd(a, b)),
      fc.tuple(fc.nat(20), fc.nat(20)).map(([a, b]) => new MoveRowCmd(a, b)),
      fc
        .tuple(fc.nat(20), fc.nat(20), plainCellTextArb)
        .map(([r, c, text]) => new UpdateCellCmd(r, c, text)),
      fc.tuple(fc.nat(20), alignmentArb).map(([c, a]) => new SetAlignCmd(c, a)),
      fc.tuple(fc.nat(20), fc.boolean()).map(([c, asc]) => new SortByColCmd(c, asc))
    ]

    fc.assert(
      fc.property(fc.commands(allCommands, { maxCommands: 25 }), (cmds) => {
        const initHeader = ['Col1', 'Col2']
        const initBody = [
          ['1', '2'],
          ['3', '4']
        ]
        const initAlignments: ColumnAlignment[] = ['none', 'none']
        const initMd = serializeTable(initHeader, initBody, initAlignments)
        const parsed = parseMarkdownTable(initMd)

        const model: TableRefModel = {
          header: [...initHeader],
          body: initBody.map((row) => [...row]),
          alignments: [...initAlignments]
        }
        const real: TableSystem = { state: parsed.state, table: parsed.table }

        fc.modelRun(() => ({ model, real }), cmds)
      }),
      getPbtParams({ numRuns: 60 })
    )
  })
})
