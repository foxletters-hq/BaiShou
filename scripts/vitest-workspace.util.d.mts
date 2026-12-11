export interface ResolveMaxWorkersOptions {
  kind?: 'default' | 'sqlite' | 'small'
  cap?: number
}

export interface ClassifyPackageTestsOptions {
  rootDir: string
  scanDirs?: string[]
  hasJsdom?: boolean
  forceNode?: Array<string | RegExp>
  forceJsdom?: Array<string | RegExp>
  forceIsolated?: Array<string | RegExp>
  extraExcludes?: Array<string | RegExp>
}

export interface ClassifiedTests {
  nodeShared: string[]
  nodeIsolated: string[]
  jsdomShared: string[]
  jsdomIsolated: string[]
}

export function resolveVitestMaxWorkers(options?: ResolveMaxWorkersOptions): number
export function classifyPackageTests(options: ClassifyPackageTestsOptions): ClassifiedTests
export function usesNativeSqliteAddon(
  rootDir: string,
  relPath: string,
  extraUsageRe?: RegExp
): boolean
export function compactVitestProjects<T extends { test: { include?: string[] } }>(
  projects: T[]
): T[]
