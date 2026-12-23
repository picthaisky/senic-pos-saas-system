import { fireEvent, screen, within } from '@testing-library/react'
import i18n from '@/i18n'
import { renderApp } from '@/test/render-app'
import { axisSteps } from './components/axis'

// Every figure of the dashboard says the same as the list it opens (mock data).

const t = i18n.t.bind(i18n)

/** The figure of the tile that a link belongs to: label and figure are alone in one box. */
const figure = async (label: string, link: string) => {
  let tile: HTMLElement = (await screen.findAllByRole('link', { name: link }))[0]
  while (!within(tile).queryByText(label)) tile = tile.parentElement!
  return within(tile).getByText(label).parentElement!.textContent!.replace(label, '')
}

describe('the figures of the dashboard', () => {
  it('open the bills they were counted from', async () => {
    const router = renderApp('/dashboard?days=30')
    const bills = Number(await figure(t('dashboard.orders'), t('dashboard.viewBills')))
    const sales = await figure(t('dashboard.totalSales'), t('dashboard.viewByDay'))
    expect(bills).toBeGreaterThan(0)

    fireEvent.click(screen.getByRole('link', { name: t('dashboard.viewBills') }))
    await screen.findByRole('heading', { level: 1, name: t('nav.orders') })
    expect(router.state.location.search).toContain('status=Completed')
    expect(
      await screen.findByText(new RegExp(`${bills}.*${sales.replace('.', '\\.')}`)),
    ).toBeInTheDocument()
  })

  it('count the items that run low like the list does', async () => {
    renderApp('/dashboard')
    const attention = within(await screen.findByRole('region', { name: t('dashboard.attention') }))
    const link = await attention.findByRole('link', { name: t('dashboard.viewLowStock') })
    const count = Number(/\d+/.exec(link.closest('li')!.textContent!)![0])

    fireEvent.click(link)
    const list = await screen.findByRole('table', { name: t('nav.inventory') })
    // One row is the header.
    await vi.waitFor(() => expect(within(list).getAllByRole('row')).toHaveLength(count + 1))
  })

  it('are in a table too, for those who cannot read a chart', async () => {
    renderApp('/dashboard')
    fireEvent.click(await screen.findByRole('button', { name: t('dashboard.showTable') }))
    const table = screen.getByRole('table', { name: t('dashboard.salesByDay') })
    expect(within(table).getAllByRole('row')).toHaveLength(8)
  })
})

describe('the axis of the chart', () => {
  it('goes in round steps past the best day', () => {
    expect(axisSteps(1830)).toEqual([0, 500, 1000, 1500, 2000])
    expect(axisSteps(2000)).toEqual([0, 500, 1000, 1500, 2000])
    expect(axisSteps(37)).toEqual([0, 10, 20, 30, 40])
    // A day without sales must not divide by nothing.
    expect(axisSteps(0)).toEqual([0, 1])
  })
})
