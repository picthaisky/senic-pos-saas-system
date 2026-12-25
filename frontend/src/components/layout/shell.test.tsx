import { startTransition } from 'react'
import { createRoot } from 'react-dom/client'
import { useActionsInPage, usePageHasActions } from './shell'

function Shell({ till }: { till: boolean }) {
  const pageHasActions = usePageHasActions()
  return (
    <>
      {!pageHasActions && <header />}
      {till && <Till />}
    </>
  )
}

function Till() {
  useActionsInPage(true)
  return <main />
}

/** As the browser would paint it: `act` would hide what is there in between. */
describe('the top bar', () => {
  const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  const before = env.IS_REACT_ACT_ENVIRONMENT
  beforeEach(() => void (env.IS_REACT_ACT_ENVIRONMENT = false))
  afterEach(() => void (env.IS_REACT_ACT_ENVIRONMENT = before))

  it('is never above the till, also when the app opens there', async () => {
    const place = document.createElement('div')
    const both: boolean[] = []
    // Called after every change, before the next paint.
    const observer = new MutationObserver(() =>
      both.push(!!place.querySelector('header') && !!place.querySelector('main')),
    )
    observer.observe(place, { childList: true, subtree: true })
    const root = createRoot(place)

    startTransition(() => root.render(<Shell till />))
    await vi.waitFor(() => expect(place.querySelector('main')).not.toBeNull())
    await new Promise((done) => setTimeout(done, 50))
    expect(place.querySelector('header')).toBeNull()

    startTransition(() => root.render(<Shell till={false} />))
    await vi.waitFor(() => expect(place.querySelector('header')).not.toBeNull())
    startTransition(() => root.render(<Shell till />))
    await vi.waitFor(() => expect(place.querySelector('header')).toBeNull())
    expect(both.length).toBeGreaterThan(2)
    expect(both).not.toContain(true)

    observer.disconnect()
    root.unmount()
  })
})
