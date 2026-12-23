import { isSaleRefusal } from '@/lib/api'
import { ordersApi } from '../api'
import type { Order, OrderRequest } from '../types'
import { withSendLock } from './send-lock'

/** How long the till waits for the server before the customer may go. */
export const ANSWER_LIMIT_MS = 8_000

/** What became of a bill that was sent. */
export type Answer =
  | { kind: 'recorded'; order: Order }
  /** The server judged it and said no. */
  | { kind: 'refused'; error: unknown }
  /** Nobody has judged it. `error` is absent when there was no answer within the limit. */
  | { kind: 'open'; error?: unknown }
  /** It was not sent: by the time it was its turn there was no need any more. */
  | { kind: 'skipped' }

async function send(request: OrderRequest): Promise<Answer> {
  try {
    const order = await ordersApi.create(request)
    // A page of a hotspot or a proxy can answer 200 as well. Only a bill counts as one.
    return order?.id && order.orderNumber ? { kind: 'recorded', order } : { kind: 'open' }
  } catch (error) {
    return isSaleRefusal(error) ? { kind: 'refused', error } : { kind: 'open', error }
  }
}

interface SendOptions {
  /** Asked when it is this bill's turn; false = do not send it. */
  wanted?: () => Promise<boolean>
  /** What the answer means for the device. Runs before another tab may send anything. */
  settle: (answer: Answer) => Promise<void>
  /** The same for an answer that comes after the limit, when nobody is waiting for it. */
  settleLate: (answer: Answer) => Promise<void>
}

/**
 * Sends one bill and resolves within the limit, whatever happens; never rejects. The time spent
 * waiting for another bill of this device counts too.
 *
 * After the limit the request is left running. The server may have recorded the sale, and its
 * answer, when it comes, is the quickest way to learn the number. Nothing depends on it: the
 * sale is still on this device and is sent again, which the server recognises by its id.
 */
export function sendBill(
  request: OrderRequest,
  { wanted, settle, settleLate }: SendOptions,
): Promise<Answer> {
  return new Promise((resolve) => {
    let expire = () => {}
    const expired = new Promise<null>((done) => {
      expire = () => done(null)
    })
    let isOver = false
    const timer = setTimeout(() => {
      isOver = true
      expire()
      resolve({ kind: 'open' })
    }, ANSWER_LIMIT_MS)

    const answered = async (answer: Answer) => {
      clearTimeout(timer)
      try {
        await settle(answer)
      } catch {
        // The device's storage failed. The answer stands; a bill left in the queue is sent
        // again, and the server answers with the same one.
      }
      resolve(answer)
    }

    void withSendLock(async () => {
      if (isOver) return
      if (wanted && !(await wanted().catch(() => true))) {
        await answered({ kind: 'skipped' })
        return
      }
      if (isOver) return
      const sending = send(request)
      const answer = await Promise.race([sending, expired])
      if (answer) await answered(answer)
      else void sending.then(settleLate).catch(() => {})
    }).catch((error: unknown) => answered({ kind: 'open', error }))
  })
}
