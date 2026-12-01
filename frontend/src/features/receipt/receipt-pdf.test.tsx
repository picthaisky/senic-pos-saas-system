import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { AxiosError, type AxiosResponse } from 'axios'
import { Toaster } from '@/components/ui'
import i18n from '@/i18n'
import { api } from '@/lib/api'
import { saveFile } from '@/lib/export-csv'
import { useNetworkStore } from '@/stores/network'
import { ReceiptPdfButton } from './print'

vi.mock('@/lib/export-csv', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/export-csv')>()),
  saveFile: vi.fn(),
}))

const t = i18n.t.bind(i18n)
const order = { id: 'o1', orderNumber: 'ORD-20261201-0001' }
const button = () => screen.getByRole('button', { name: t('receipt.pdf') })

function show() {
  render(
    <>
      <ReceiptPdfButton order={order} />
      <Toaster />
    </>,
  )
}

beforeEach(() => useNetworkStore.setState({ online: true }))
afterEach(() => {
  vi.restoreAllMocks()
  vi.mocked(saveFile).mockClear()
})

describe('saving a receipt as a PDF', () => {
  it('asks the server for the file of that bill and saves it under the bill’s number', async () => {
    const pdf = new Blob(['%PDF-1.7'], { type: 'application/pdf' })
    const get = vi.spyOn(api, 'get').mockResolvedValue({ data: pdf } as AxiosResponse)
    show()

    fireEvent.click(button())

    await waitFor(() => expect(saveFile).toHaveBeenCalledOnce())
    expect(get).toHaveBeenCalledExactlyOnceWith('/orders/o1/receipt', { responseType: 'blob' })
    expect(saveFile).toHaveBeenCalledWith('receipt-ORD-20261201-0001.pdf', pdf)
    await waitFor(() => expect(button()).toBeEnabled())
  })

  it('says so when the file cannot be made, saves nothing, and can be tried again', async () => {
    const response = { status: 500, data: {} } as AxiosResponse
    vi.spyOn(api, 'get').mockRejectedValue(
      new AxiosError('failed', AxiosError.ERR_BAD_RESPONSE, undefined, null, response),
    )
    show()

    fireEvent.click(button())

    expect(await screen.findByText(t('receipt.pdfFailed'))).toBeInTheDocument()
    expect(saveFile).not.toHaveBeenCalled()
    expect(button()).toBeEnabled()
  })

  it('is not offered while offline: the server draws the file', () => {
    useNetworkStore.setState({ online: false })
    const get = vi.spyOn(api, 'get')
    show()

    expect(button()).toBeDisabled()
    fireEvent.click(button())
    expect(get).not.toHaveBeenCalled()
  })
})
