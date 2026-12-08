import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import type { BenchmarkMetric, BenchmarkReport } from '../stats.util'

export async function writeBenchmarkSuiteReport(
  partName: string,
  metrics: readonly BenchmarkMetric[]
): Promise<void> {
  const report: BenchmarkReport = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    runtime: {
      node: process.version,
      platform: process.platform,
      arch: process.arch
    },
    metrics: [...metrics]
  }

  const outputDir = process.env.BAISHOU_BENCH_REPORT_DIR
  if (outputDir) {
    await fs.mkdir(outputDir, { recursive: true })
    const partPath = path.join(outputDir, `${partName}.json`)
    await fs.writeFile(partPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
    return
  }

  const outputFile = process.env.BAISHOU_BENCH_REPORT_FILE
  if (outputFile) {
    await fs.mkdir(path.dirname(outputFile), { recursive: true })
    await fs.writeFile(outputFile, `${JSON.stringify(report, null, 2)}\n`, 'utf8')
  }
}
