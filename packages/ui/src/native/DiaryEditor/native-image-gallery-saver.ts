export type NativeSaveImageToGalleryHandler = (uri: string) => Promise<void>

let registeredSaveHandler: NativeSaveImageToGalleryHandler | null = null

export function registerNativeSaveImageToGallery(
  handler: NativeSaveImageToGalleryHandler | null
): void {
  registeredSaveHandler = handler
}

export function getNativeSaveImageToGallery(): NativeSaveImageToGalleryHandler | null {
  return registeredSaveHandler
}
