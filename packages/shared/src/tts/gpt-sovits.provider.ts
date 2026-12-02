import type {
  TtsProvider,
  TtsProviderConfig,
  TtsSynthesizeRequest,
  TtsSynthesizeResponse
} from '../types/tts.types'
import { uint8ArrayToBase64 as encodeBytesBase64 } from './bytes-base64'
import { resolveRefAudioMimeFromBytes as detectSampleMime } from './ref-audio-format.util'
import { normalizeRefAudioPath as sanitizeSamplePath } from './ref-audio-path.util'
import { TtsApiError } from './tts.errors'
import { readTtsRefAudioBytes as loadSampleBytes } from './tts-ref-audio.util'

const SOVITS_PROVIDER_ID = 'gpt-sovits'
const DEFAULT_STEPS = 8
const SAMPLE_FILENAME = 'ref_sample.wav'
const JSON_CONTENT_HEADER = { 'Content-Type': 'application/json' } as const

/** GPT-SoVITS 官方 Gradio WebUI 推理接口公开参数（外部事实契约） */
const GRADIO_SYNTH_SPEC = {
  fnIndex: 1,
  cutLabel: '凑四句一切',
  topK: 15,
  topP: 1,
  temperature: 1,
  pauseSec: 0.3
} as const

const GRADIO_LANG_MAP: Readonly<Record<string, string>> = {
  zh: '中文',
  'zh-cn': '中文',
  'zh-hans': '中文',
  all_zh: '中文',
  en: '英文',
  ja: '日文',
  jp: '日文',
  all_ja: '日文',
  yue: '粤语',
  all_yue: '粤语',
  ko: '韩文',
  all_ko: '韩文'
}

interface NormalizedSynthesisParams {
  originUrl: string
  text: string
  textLang: string
  samplePath: string
  sampleTranscript: string
  sampleLang: string
  speedRatio: number
  audioFormat: string
  steps: number
}

type RestProbeResult =
  | { kind: 'audio'; base64: string }
  | { kind: 'fallback' }
  | { kind: 'offline'; reason: string }

interface GradioSseMessage {
  msg?: unknown
  event_id?: unknown
  output?: { data?: unknown; error?: unknown }
}

function createSovitsError(message: string, status = 500): TtsApiError {
  return new TtsApiError(message, status, SOVITS_PROVIDER_ID)
}

function postJsonPayload(endpoint: string, payload: unknown): Promise<Response> {
  return fetch(endpoint, {
    method: 'POST',
    headers: JSON_CONTENT_HEADER,
    body: JSON.stringify(payload)
  })
}

function toCleanLangCode(input: unknown): string {
  return typeof input === 'string' && input.trim() ? input.trim().toLowerCase() : 'zh'
}

function toSampleSteps(input: unknown): number {
  const num = typeof input === 'number' ? input : Number(input)
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : DEFAULT_STEPS
}

function carriesBinaryAudio(res: Response): boolean {
  if (!res.ok) return false
  const mime = res.headers.get('content-type')?.toLowerCase() ?? ''
  if (!mime) return true
  return (
    mime.includes('audio/') ||
    mime.includes('application/octet-stream') ||
    mime.includes('binary/octet-stream')
  )
}

async function readBinaryBase64(res: Response): Promise<string> {
  return encodeBytesBase64(new Uint8Array(await res.arrayBuffer()))
}

function parseSynthesisParams(
  req: TtsSynthesizeRequest,
  cfg: TtsProviderConfig
): NormalizedSynthesisParams {
  const rawSample = typeof req.settings.refAudioPath === 'string' ? req.settings.refAudioPath : ''
  const samplePath = sanitizeSamplePath(rawSample)
  if (!samplePath) {
    throw createSovitsError('GPT-SoVITS 合成前需指定参考音频路径 (refAudioPath)', 400)
  }
  const rawSpeed = req.settings.speed
  const speedRatio =
    typeof rawSpeed === 'number' && Number.isFinite(rawSpeed) && rawSpeed > 0 ? rawSpeed : 1.0
  const rawFmt =
    typeof req.settings.responseFormat === 'string' ? req.settings.responseFormat.trim() : ''

  return {
    originUrl: cfg.baseUrl.trim().replace(/\/+$/, ''),
    text: req.text,
    textLang: toCleanLangCode(req.settings.textLang),
    samplePath,
    sampleTranscript: typeof req.settings.promptText === 'string' ? req.settings.promptText : '',
    sampleLang: toCleanLangCode(req.settings.promptLang),
    speedRatio,
    audioFormat: rawFmt || 'wav',
    steps: toSampleSteps(req.settings.sampleSteps)
  }
}

async function probeDirectRestSynthesis(
  params: NormalizedSynthesisParams
): Promise<RestProbeResult> {
  try {
    const v2Res = await postJsonPayload(`${params.originUrl}/tts`, {
      text: params.text,
      text_lang: params.textLang,
      ref_audio_path: params.samplePath,
      prompt_text: params.sampleTranscript,
      prompt_lang: params.sampleLang,
      speed_factor: params.speedRatio,
      media_type: params.audioFormat,
      sample_steps: params.steps,
      streaming_mode: false
    })
    if (carriesBinaryAudio(v2Res)) {
      return { kind: 'audio', base64: await readBinaryBase64(v2Res) }
    }
    if (v2Res.status === 404 || !v2Res.ok) {
      const v1Target = new URL(`${params.originUrl}/`)
      v1Target.searchParams.set('text', params.text)
      v1Target.searchParams.set('text_language', params.textLang)
      v1Target.searchParams.set('refer_wav_path', params.samplePath)
      v1Target.searchParams.set('prompt_text', params.sampleTranscript)
      v1Target.searchParams.set('prompt_language', params.sampleLang)
      v1Target.searchParams.set('speed', String(params.speedRatio))

      const v1Res = await fetch(v1Target.toString(), { method: 'GET' })
      if (carriesBinaryAudio(v1Res)) {
        return { kind: 'audio', base64: await readBinaryBase64(v1Res) }
      }
      if (!v1Res.ok) await v1Res.text().catch((): string => '')
    }
    return { kind: 'fallback' }
  } catch (err) {
    return { kind: 'offline', reason: err instanceof Error ? err.message : String(err) }
  }
}

function buildSampleMultipartForm(samplePath: string, sampleBytes: Uint8Array): FormData {
  const form = new FormData()
  const mimeType = detectSampleMime(sampleBytes, samplePath)
  try {
    const copy = new Uint8Array(sampleBytes.byteLength)
    copy.set(sampleBytes)
    form.append('files', new Blob([copy.buffer], { type: mimeType }), SAMPLE_FILENAME)
    return form
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (!msg.toLowerCase().includes('arraybuffer')) throw err
  }
  const fileUri = /^file:\/\//i.test(samplePath)
    ? samplePath
    : `file://${samplePath.replace(/\\/g, '/')}`
  form.append('files', { uri: fileUri, name: SAMPLE_FILENAME, type: mimeType } as unknown as Blob)
  return form
}

async function uploadSampleToGradio(originUrl: string, samplePath: string): Promise<string> {
  const sampleBytes = await loadSampleBytes(samplePath, SOVITS_PROVIDER_ID)
  const uploadRes = await fetch(`${originUrl}/upload`, {
    method: 'POST',
    body: buildSampleMultipartForm(samplePath, sampleBytes)
  })
  const uploaded = (await uploadRes.json().catch((): null => null)) as unknown
  const remoteFile =
    Array.isArray(uploaded) && typeof uploaded[0] === 'string' ? uploaded[0].trim() : ''
  if (!uploadRes.ok || !remoteFile) {
    throw createSovitsError('GPT-SoVITS WebUI 上传参考音频样本失败', uploadRes.status || 500)
  }
  return remoteFile
}

function evaluateSseFrame(
  rawFrame: string,
  targetEventId: string,
  holder: { cached: { data?: unknown; error?: unknown } | null }
): { finished: boolean; output: { data?: unknown; error?: unknown } | null } {
  const dataEntry = rawFrame.split(/\r?\n/).find((line) => line.startsWith('data:'))
  if (!dataEntry) return { finished: false, output: null }

  const msg = JSON.parse(dataEntry.slice(5).trim()) as GradioSseMessage
  if (msg.msg === 'heartbeat' || msg.event_id !== targetEventId) {
    return { finished: false, output: null }
  }
  const out = msg.output && typeof msg.output === 'object' ? msg.output : null
  if (out && (Array.isArray(out.data) || out.error)) holder.cached = out

  if (msg.msg === 'process_completed') {
    const finalOut = out ?? holder.cached
    if (!finalOut || (!Array.isArray(finalOut.data) && !finalOut.error)) {
      throw new Error('Gradio 队列任务结束但缺少输出负载')
    }
    return { finished: true, output: finalOut }
  }
  return { finished: false, output: null }
}

async function consumeGradioQueueStream(
  originUrl: string,
  sessionToken: string,
  eventId: string
): Promise<{ data?: unknown; error?: unknown }> {
  const sseTarget = new URL(`${originUrl}/queue/data`)
  sseTarget.searchParams.set('session_hash', sessionToken)
  const sseRes = await fetch(sseTarget.toString(), { headers: { Accept: 'text/event-stream' } })
  if (!sseRes.ok) throw new Error(`Gradio 队列流返回异常状态 (${sseRes.status})`)

  const holder = { cached: null as { data?: unknown; error?: unknown } | null }
  if (!sseRes.body) {
    for (const frame of (await sseRes.text()).split(/\r?\n\r?\n/)) {
      const step = evaluateSseFrame(frame, eventId, holder)
      if (step.finished && step.output) return step.output
    }
    if (holder.cached) return holder.cached
    throw new Error('Gradio 队列响应未包含完成事件')
  }

  const reader = sseRes.body.getReader()
  const decoder = new TextDecoder()
  let chunkBuffer = ''
  while (true) {
    const { done, value } = await reader.read()
    if (value) chunkBuffer += decoder.decode(value, { stream: !done })
    let delim = /\r?\n\r?\n/.exec(chunkBuffer)
    while (delim) {
      const frame = chunkBuffer.slice(0, delim.index)
      chunkBuffer = chunkBuffer.slice(delim.index + delim[0].length)
      const step = evaluateSseFrame(frame, eventId, holder)
      if (step.finished && step.output) return step.output
      delim = /\r?\n\r?\n/.exec(chunkBuffer)
    }
    if (done) {
      if (chunkBuffer.trim()) {
        const tail = evaluateSseFrame(chunkBuffer, eventId, holder)
        if (tail.finished && tail.output) return tail.output
      }
      if (holder.cached) return holder.cached
      throw new Error('Gradio 事件流在推理完成前关闭')
    }
  }
}

function resolveGradioResultAudioUrl(originUrl: string, dataField: unknown): string | null {
  const first = Array.isArray(dataField) ? dataField[0] : dataField
  if (!first) return null
  let ref = ''
  if (typeof first === 'string') {
    ref = first.trim()
  } else if (typeof first === 'object') {
    const obj = first as Record<string, unknown>
    for (const key of ['url', 'path', 'name'] as const) {
      if (typeof obj[key] === 'string' && obj[key].trim()) {
        ref = obj[key].trim()
        break
      }
    }
  }
  if (!ref) return null
  if (/^https?:\/\//i.test(ref)) return ref
  if (ref.startsWith('/')) return new URL(ref, `${originUrl}/`).toString()
  return `${originUrl}/file=${encodeURIComponent(ref)}`
}

async function runGradioWebUiSynthesis(
  params: NormalizedSynthesisParams,
  offlineDetail?: string
): Promise<TtsSynthesizeResponse> {
  let configReachable = false
  let failReason = offlineDetail ?? ''
  try {
    const cfgRes = await fetch(`${params.originUrl}/config`, { method: 'GET' })
    configReachable = cfgRes.ok
  } catch (err) {
    failReason = err instanceof Error ? err.message : String(err)
  }
  if (!configReachable) {
    const errText = failReason
      ? `GPT-SoVITS 无法连接到服务: ${failReason}`
      : 'GPT-SoVITS 服务未暴露兼容接口（需开启 api_v2、api.py 或 Gradio WebUI）'
    throw createSovitsError(errText, 500)
  }
  if (!params.sampleTranscript.trim()) {
    throw createSovitsError('GPT-SoVITS WebUI 模式需要填写参考音频文本 (promptText)', 400)
  }

  try {
    const remoteSamplePath = await uploadSampleToGradio(params.originUrl, params.samplePath)
    const sessionToken = `bs_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
    const joinRes = await postJsonPayload(`${params.originUrl}/queue/join`, {
      fn_index: GRADIO_SYNTH_SPEC.fnIndex,
      session_hash: sessionToken,
      data: [
        { path: remoteSamplePath, orig_name: SAMPLE_FILENAME },
        params.sampleTranscript,
        GRADIO_LANG_MAP[params.sampleLang] ?? '中文',
        params.text,
        GRADIO_LANG_MAP[params.textLang] ?? '中文',
        GRADIO_SYNTH_SPEC.cutLabel,
        GRADIO_SYNTH_SPEC.topK,
        GRADIO_SYNTH_SPEC.topP,
        GRADIO_SYNTH_SPEC.temperature,
        false,
        params.speedRatio,
        false,
        [],
        params.steps,
        false,
        GRADIO_SYNTH_SPEC.pauseSec
      ]
    })
    const joinData = (await joinRes.json().catch((): null => null)) as { event_id?: unknown } | null
    const eventId = typeof joinData?.event_id === 'string' ? joinData.event_id : ''
    if (!joinRes.ok || !eventId) {
      throw createSovitsError('GPT-SoVITS WebUI 提交推理任务失败', joinRes.status || 500)
    }

    const queueResult = await consumeGradioQueueStream(params.originUrl, sessionToken, eventId)
    if (queueResult.error) {
      throw createSovitsError(`GPT-SoVITS WebUI 推理异常: ${String(queueResult.error)}`, 500)
    }
    const downloadUrl = resolveGradioResultAudioUrl(params.originUrl, queueResult.data)
    if (!downloadUrl) throw createSovitsError('GPT-SoVITS WebUI 未返回有效音频地址', 500)

    const audioRes = await fetch(downloadUrl, { method: 'GET' })
    if (!audioRes.ok) {
      throw createSovitsError('GPT-SoVITS WebUI 下载合成音频失败', audioRes.status || 500)
    }
    return { audioBase64: await readBinaryBase64(audioRes), format: params.audioFormat }
  } catch (err) {
    if (err instanceof TtsApiError) throw err
    const detail = err instanceof Error ? err.message : String(err)
    throw createSovitsError(`GPT-SoVITS 无法连接到服务: ${detail}`, 500)
  }
}

export class GptSovitsProvider implements TtsProvider {
  readonly id = SOVITS_PROVIDER_ID
  readonly name = 'GPT-SoVITS 本地服务'

  supportsModel(_modelId: string): boolean {
    return true
  }

  async synthesize(
    request: TtsSynthesizeRequest,
    config: TtsProviderConfig
  ): Promise<TtsSynthesizeResponse> {
    const params = parseSynthesisParams(request, config)
    const direct = await probeDirectRestSynthesis(params)
    if (direct.kind === 'audio') {
      return { audioBase64: direct.base64, format: params.audioFormat }
    }
    return runGradioWebUiSynthesis(params, direct.kind === 'offline' ? direct.reason : undefined)
  }
}
