import { fileToChatAttachment, type InputBarAttachment } from './input-bar-attachment.util'

export type InputBarAttachmentIntake = 'companion'

export function listDataTransferTypes(dataTransfer: DataTransfer | null): string[] {
  if (!dataTransfer) return []
  return Array.from(dataTransfer.types || [])
}

export function shouldAcceptAttachmentDrag(
  dataTransfer: DataTransfer | null,
  _intake: InputBarAttachmentIntake = 'companion'
): boolean {
  const types = listDataTransferTypes(dataTransfer)
  return types.includes('Files')
}

export function collectDroppedFiles(dataTransfer: DataTransfer | null): File[] {
  if (!dataTransfer?.files) return []
  return Array.from(dataTransfer.files)
}

export async function ingestDroppedAttachments(params: {
  dataTransfer: DataTransfer
  intake?: InputBarAttachmentIntake
  fileToAttachment?: (file: File) => Promise<InputBarAttachment>
}): Promise<InputBarAttachment[]> {
  const files = collectDroppedFiles(params.dataTransfer)
  const toAttachment = params.fileToAttachment ?? fileToChatAttachment
  return Promise.all(files.map((file) => toAttachment(file)))
}
