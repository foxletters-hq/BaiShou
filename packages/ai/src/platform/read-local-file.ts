/// <reference path="./pdf-parse.d.ts" />
import fs from 'fs'
import { createRequire } from 'node:module'
import { extractPromptDocumentText, PROMPT_CONVERTIBLE_DOCUMENT_MAX_BYTES } from '@baishou/shared'

/** 必须从 node_modules 加载（electron-vite 将 pdf-parse 标为 external） */
const nodeRequire = createRequire(import.meta.url)

/** 桌面 Node/Electron：可读本地路径 */
export function canReadLocalPath(filePath: string): boolean {
  return Boolean(filePath)
}

export function readLocalFileAsBase64(filePath: string): string {
  if (!filePath) return ''
  return fs.readFileSync(filePath).toString('base64')
}

export async function readLocalFileAsBase64Async(filePath: string): Promise<string> {
  if (!filePath) return ''
  const buf = await fs.promises.readFile(filePath)
  return buf.toString('base64')
}

export async function readLocalFileBufferAsync(filePath: string): Promise<Buffer | null> {
  if (!filePath) return null
  try {
    return await fs.promises.readFile(filePath)
  } catch {
    return null
  }
}

export async function readLocalTextFile(filePath: string, maxBytes?: number): Promise<string> {
  if (!filePath) return ''
  if (!maxBytes || maxBytes <= 0) {
    return await fs.promises.readFile(filePath, 'utf8')
  }
  const handle = await fs.promises.open(filePath, 'r')
  try {
    const buf = Buffer.alloc(maxBytes)
    const { bytesRead } = await handle.read(buf, 0, maxBytes, 0)
    return buf.subarray(0, bytesRead).toString('utf8')
  } finally {
    await handle.close()
  }
}

export async function readPdfTextFromPath(filePath: string): Promise<string> {
  if (!filePath) return ''
  const pdfParse = nodeRequire('pdf-parse') as (buffer: Buffer) => Promise<{ text?: string }>
  const dataBuffer = await fs.promises.readFile(filePath)
  const pdfData = await pdfParse(dataBuffer)
  return pdfData.text || ''
}

export async function readLocalDocumentText(
  filePath: string,
  fileName?: string,
  mimeType?: string
): Promise<string> {
  if (!filePath) return ''
  const stat = await fs.promises.stat(filePath)
  if (stat.size > PROMPT_CONVERTIBLE_DOCUMENT_MAX_BYTES) {
    throw new Error('Document file exceeds maximum size limit')
  }
  const buf = await fs.promises.readFile(filePath)
  return extractPromptDocumentText(fileName || filePath, new Uint8Array(buf), mimeType)
}
