import { Platform } from 'react-native'
import { pick, types, isErrorWithCode, errorCodes } from '@react-native-documents/picker'

export interface PickedFile {
  uri: string
  name: string
  type: string
  error?: string
}

/**
 * PDF and PNG, spelled the way each platform expects.
 *
 * Android matches on MIME types, iOS on Uniform Type Identifiers. A MIME type
 * handed to the iOS picker matches nothing at all, so every file greys out and
 * the picker looks broken rather than restrictive — it opens, and then refuses
 * to let anything be chosen, including the PDFs it is supposed to accept.
 *
 * The library's `types` map already resolves per platform, but it has no PNG
 * entry, so that one is written out. `public.png` is Apple's UTI for it.
 */
const CERTIFICATE_TYPES = [
  types.pdf,
  Platform.select({ ios: 'public.png', default: 'image/png' })!,
]

/**
 * A medical certificate is whatever the clinic gave the employee — usually an
 * emailed PDF, sometimes a scan.
 *
 * PDF and PNG only, matching what the server accepts: JPEG was dropped because
 * its lossy compression can blur the small print on a scanned certificate. The
 * server remains the authority — this list only stops the employee choosing a
 * file that would be refused after uploading it.
 *
 * Returns null when the employee backs out, which is an ordinary outcome and
 * not something to report as a failure.
 */
export const pickCertificate = async (): Promise<PickedFile | null> => {
  try {
    const [file] = await pick({
      type: CERTIFICATE_TYPES,
      allowMultiSelection: false,
    })
    if (!file?.uri) return null
    return {
      uri: file.uri,
      name: file.name ?? 'certificate',
      // Fall back to PDF only when the OS gave no type: a wrong guess here is
      // rejected server-side, which is the safer direction to be wrong in.
      type: file.type ?? 'application/pdf',
    }
  } catch (caught) {
    if (isErrorWithCode(caught) && caught.code === errorCodes.OPERATION_CANCELED) return null
    return {
      uri: '', name: '', type: '',
      error: 'Could not open your files. Certificates must be a PDF or PNG.',
    }
  }
}
