import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { FileReady } from '@/components/FileReady'
import i18n from '@/i18n'
import { saveFile, useReadyFile } from './save-file'

const t = i18n.t.bind(i18n)
const receipt = new Blob(['%PDF'], { type: 'application/pdf' })

let saved: string[]
/** How the share panel of the phone answers, one after the other. */
let share: ReturnType<typeof vi.fn>

function onDevice({ standalone, canShare = true }: { standalone?: boolean; canShare?: boolean }) {
  share = vi.fn(async () => {})
  const own = { standalone, share, canShare: canShare ? () => true : undefined }
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), own))
}

beforeEach(() => {
  saved = []
  URL.createObjectURL = () => 'blob:file'
  URL.revokeObjectURL = () => {}
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: {
    download: string
  }) {
    saved.push(this.download)
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  useReadyFile.setState({ file: null })
})

it.each([
  ['in a browser', { standalone: false }],
  ['in an installed app that is not on an Apple device', {}],
  ['on an iPhone that cannot share files', { standalone: true, canShare: false }],
])('%s the browser saves the file', (_, device) => {
  onDevice(device)
  saveFile('receipt-1.pdf', receipt)
  expect(saved).toEqual(['receipt-1.pdf'])
  expect(share).not.toHaveBeenCalled()
})

it('on the home screen of an iPhone the share panel takes it, and closing the panel is no fault', async () => {
  onDevice({ standalone: true })
  share.mockRejectedValue(new DOMException('', 'AbortError'))
  render(<FileReady />)
  saveFile('receipt-1.pdf', receipt)
  await waitFor(() => expect(share).toHaveBeenCalledOnce())
  const [{ files }] = share.mock.calls[0]
  expect([files[0].name, files[0].type]).toEqual(['receipt-1.pdf', 'application/pdf'])
  expect(saved).toEqual([])
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

it('asks for another tap when the first was too long ago', async () => {
  onDevice({ standalone: true })
  share.mockRejectedValueOnce(new DOMException('', 'NotAllowedError'))
  render(<FileReady />)
  saveFile('receipt-1.pdf', receipt)
  const dialog = await screen.findByRole('dialog', { name: t('common.fileReady') })
  expect(dialog).toHaveTextContent('receipt-1.pdf')
  fireEvent.click(screen.getByRole('button', { name: t('common.shareFile') }))
  expect(share).toHaveBeenCalledTimes(2)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})
