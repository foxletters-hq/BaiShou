import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const screenDir = join(dirname(fileURLToPath(import.meta.url)), '..')

describe('OfficialCloudVersionDetailScreen busy action spinner', () => {
  it('replaces footer action icons with spinner while restoring or purging a version', () => {
    const detailSrc = readFileSync(join(screenDir, 'OfficialCloudVersionDetailScreen.tsx'), 'utf8')
    expect(detailSrc).toContain("detail.busyAction !== 'restore' ?")
    expect(detailSrc).toContain("detail.busyAction !== 'purge' ?")
  })
})
