export class EventEmitter {
  addListener() {
    return { remove: () => undefined }
  }
  removeAllListeners() {}
  emit() {}
}

export class NativeModule extends EventEmitter {}
export class SharedObject extends EventEmitter {}
export class CodedError extends Error {
  constructor(
    public code: string,
    message: string
  ) {
    super(message)
  }
}

export function requireNativeModule(): Record<string, unknown> {
  class BaseFsNode {
    constructor(public uri = 'file:///sandbox/') {}
    validatePath() {}
  }
  return {
    documentDirectory: 'file:///sandbox/documents/',
    cacheDirectory: 'file:///sandbox/cache/',
    bundleDirectory: 'file:///sandbox/bundle/',
    FileSystemFile: class extends BaseFsNode {},
    FileSystemDirectory: class extends BaseFsNode {},
    FileSystemPath: class extends BaseFsNode {}
  }
}

export function requireOptionalNativeModule(): null {
  return null
}

export const Platform = {
  OS: 'android'
}
