import { create } from 'zustand'

/** In the app on the home screen of an iPhone or iPad. Only their browser has the property. */
export const onAppleHomeScreen = () => (navigator as { standalone?: boolean }).standalone === true

/** A file that can only be handed over at a tap. components/FileReady.tsx asks for it. */
export const useReadyFile = create<{ file: File | null }>(() => ({ file: null }))

/**
 * Hands a file to the browser to save. On the home screen of an iPhone that does not work: the
 * file opens on a page with no way back to the app, or nothing happens at all (WebKit bugs 290847
 * and 275288). There the phone's share panel takes it, which can also keep it or print it.
 */
export function saveFile(filename: string, blob: Blob) {
  const file = new File([blob], filename, { type: blob.type })
  if (onAppleHomeScreen() && navigator.canShare?.({ files: [file] })) void shareFile(file)
  else download(file)
}

export async function shareFile(file: File) {
  try {
    await navigator.share({ files: [file] })
  } catch (error) {
    // The tap was too long ago, because the file took its time. Any other error is the panel
    // being closed without a choice.
    if ((error as Error).name === 'NotAllowedError') useReadyFile.setState({ file })
  }
}

function download(file: File) {
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  document.body.append(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}
