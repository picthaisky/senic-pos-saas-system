import type { UseQueryResult } from '@tanstack/react-query'

type Asked = Pick<UseQueryResult, 'isError' | 'isPending' | 'fetchStatus'>

/**
 * Nothing came, and nothing will without help: the request failed, or it is held back because the
 * device is offline. The second is no error to the query library: without this check the page
 * would show its spinner for as long as the network is away.
 */
export const cannotLoad = (query: Asked) =>
  query.isError || (query.isPending && query.fetchStatus === 'paused')
