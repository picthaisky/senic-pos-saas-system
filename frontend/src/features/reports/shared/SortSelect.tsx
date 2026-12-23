import { useTranslation } from 'react-i18next'
import { Select } from '@/components/ui'
import type { Address } from './address'

interface SortSelectProps {
  address: Address
  /** The fields to sort by, as the API names them, with the name of the column. */
  fields: { key: string; label: string; text?: boolean }[]
}

/** The order of a list, for a phone: the cards have no headers to press. */
export function SortSelect({ address, fields }: SortSelectProps) {
  const { t } = useTranslation()
  return (
    <Select
      label={t('table.sortBy')}
      value={address.params.get('sort') ?? ''}
      onChange={(event) => address.change({ sort: event.target.value || null, page: null })}
    >
      <option value="">{t('filters.sortDefault')}</option>
      {fields.flatMap(({ key, label, text }) => [
        <option key={key} value={key}>
          {t(text ? 'filters.sortAz' : 'filters.sortUp', { field: label })}
        </option>,
        <option key={`-${key}`} value={`-${key}`}>
          {t(text ? 'filters.sortZa' : 'filters.sortDown', { field: label })}
        </option>,
      ])}
    </Select>
  )
}
