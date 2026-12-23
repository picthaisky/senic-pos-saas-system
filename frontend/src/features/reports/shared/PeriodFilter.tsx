import { useTranslation } from 'react-i18next'
import { Chip, ChipGroup, DateField } from '@/components/ui'
import { type Address, useDraft } from './address'
import { lastDaysParams, type Period, type Preset, PRESETS } from './period'

interface PeriodFilterProps {
  address: Address
  period: Period
  /** The period of the page when the address names none. */
  defaultDays: Preset
}

/** One tap for the usual periods. Writes `from` and `to`, and goes back to the first page. */
export function PeriodChips({ address, period, defaultDays }: PeriodFilterProps) {
  const { t } = useTranslation()
  return (
    <ChipGroup label={t('dashboard.period')} scroll>
      {PRESETS.map((days) => (
        <Chip
          key={days}
          compact
          pressed={period.preset === days}
          onClick={() =>
            address.change({
              ...(days === defaultDays ? { from: null, to: null } : lastDaysParams(days)),
              page: null,
            })
          }
        >
          {days === 1 ? t('filters.today') : t('dashboard.lastDays', { count: days })}
        </Chip>
      ))}
      <Chip
        compact
        pressed={period.preset === null}
        // Starts from the days on screen, now as fixed dates.
        onClick={() => address.change({ from: period.from, to: period.to, page: null })}
      >
        {t('filters.custom')}
      </Chip>
    </ChipGroup>
  )
}

// While a year is being typed the browser reports the years 2, 20 and 202 on the way.
const isReady = (day: string) => day === '' || day >= '2000'

/** The two dates, for a period that is none of the usual ones. */
export function PeriodDates({ address, period }: Omit<PeriodFilterProps, 'defaultDays'>) {
  const { t } = useTranslation()
  const [from, setFrom] = useDraft(
    period.from,
    (day) => address.change({ from: day, page: null }),
    { ready: isReady },
  )
  const [to, setTo] = useDraft(period.to, (day) => address.change({ to: day, page: null }), {
    ready: isReady,
  })
  if (period.preset !== null) return null
  const reversed = period.from !== '' && period.to !== '' && period.from > period.to

  return (
    <div className="grid grid-cols-1 gap-3 min-[360px]:grid-cols-2 sm:max-w-md">
      <DateField
        label={t('orders.from')}
        value={from}
        max={period.to || undefined}
        onChange={(event) => setFrom(event.target.value)}
      />
      <DateField
        label={t('orders.to')}
        value={to}
        min={period.from || undefined}
        error={reversed ? t('orders.rangeInvalid') : undefined}
        onChange={(event) => setTo(event.target.value)}
      />
    </div>
  )
}
