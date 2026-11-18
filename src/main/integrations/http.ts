const TIMEOUT_MS = 4000

/** fetch with a timeout and a readable error that names the device. */
export async function request(url: string, init: RequestInit = {}, what = url): Promise<Response> {
  let res: Response
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch (err) {
    const reason = err instanceof Error && err.name === 'TimeoutError' ? 'no response' : String(err)
    throw new Error(`${what}: ${reason}`)
  }
  if (!res.ok) throw new Error(`${what}: HTTP ${res.status} ${await res.text().catch(() => '')}`.trim())
  return res
}
