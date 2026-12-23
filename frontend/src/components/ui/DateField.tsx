import { useTranslation } from 'react-i18next'
import { formatIsoDay } from '@/lib/format'
import { Input, type InputProps } from './Field'

interface DateFieldProps extends Omit<InputProps, 'type' | 'value' | 'trailing' | 'leading'> {
  /** The chosen day as `YYYY-MM-DD`, or '' for none. */
  value: string
}

/**
 * The browser's date field, with the chosen day written under it the way the app writes dates.
 * The field itself follows the settings of the device, so 03/04 can mean two different days.
 */
export function DateField({ value, hint, ...props }: DateFieldProps) {
  useTranslation() // the written day follows the language
  return <Input type="date" value={value} hint={value ? formatIsoDay(value) : hint} {...props} />
}
