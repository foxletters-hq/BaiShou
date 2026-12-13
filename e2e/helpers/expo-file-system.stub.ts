export const Paths = {
  document: { uri: 'file:///tmp/baishou-e2e-doc/' },
  cache: { uri: 'file:///tmp/baishou-e2e-cache/' }
}

export class File {
  readonly uri: string
  readonly exists = false
  readonly size = 0
  readonly modificationTime: number | null = null

  constructor(...uris: Array<string | { uri: string }>) {
    this.uri = uris.map((u) => (typeof u === 'string' ? u : u.uri)).join('/')
  }

  async text(): Promise<string> {
    return ''
  }

  async base64(): Promise<string> {
    return ''
  }

  write(): void {
    // no-op stub for Node E2E (real vault I/O runs through NodeFileSystem)
  }

  delete(): void {
    // no-op
  }

  copy(): void {
    // no-op
  }

  move(): void {
    // no-op
  }
}

export class Directory {
  readonly uri: string
  readonly exists = false

  constructor(...uris: Array<string | { uri: string }>) {
    this.uri = uris.map((u) => (typeof u === 'string' ? u : u.uri)).join('/')
  }

  create(): void {
    // no-op
  }

  delete(): void {
    // no-op
  }

  list(): Array<File | Directory> {
    return []
  }
}
